import assert from 'node:assert/strict'
import { test } from 'node:test'
import { motors, rockets } from '../data/examples.ts'
import { defaults, preset } from '../flight/models.ts'
import { createRecording, emptyInput, Recorder } from '../flight/recorder.ts'
import { resume, sessionData } from '../flight/cache.ts'
import { defaultView } from '../scene/camera.ts'
import type { Config, FinAxes } from '../types.ts'
import { airframe, withFlow } from './airframe.ts'
import { CURRENT_PHYSICS, DT, initialFrame, step } from './index.ts'
import { finLoads } from './loads.ts'
import { integrateRates } from './rotation.ts'
import { massProperties } from './inertia.ts'
import { dot, norm, sub } from './vector.ts'

const idle = emptyInput()
const zero = { pitch: 0, yaw: 0, roll: 0 }
const undamped = { transverse: 0, roll: 0 }
const symmetric = { center: 0.5, inertia: { pitch: 2, yaw: 2, roll: 0.5 } }
const release: Config = {
  ...defaults(),
  control: 'manual',
  launcher: 'air',
  airSpeed: 35,
  airAltitude: 200,
  elevation: 90,
  windSpeed: 0,
  recovery: 'off',
  servo: { model: 'instant', speed: 180, delayMs: 0 },
}

function near(actual: number, expected: number, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) < tolerance, `expected ${expected}, got ${actual}`)
}

test('constant single-axis moments integrate as torque divided by principal inertia', () => {
  for (const axis of ['pitch', 'yaw', 'roll'] as const) {
    const applied = { ...zero, [axis]: -0.75 }
    let rate = zero
    for (let i = 1; i <= 100; i++) {
      const sample = integrateRates(symmetric, rate, applied, undamped, DT)
      const expected = applied[axis] / symmetric.inertia[axis]
      near(sample.acceleration[axis], expected)
      near(sample.rate[axis], i * DT * expected)
      near(sample.torque[axis], applied[axis])
      rate = sample.rate
    }
  }
})

test('free precession couples body rates without adding energy or external torque', () => {
  let rate: FinAxes = { pitch: 1, yaw: 0, roll: 4 }
  for (let i = 0; i < 1000; i++) {
    const next = integrateRates(symmetric, rate, zero, undamped, DT)
    if (!i) assert.ok(next.rate.yaw > 0 && next.rate.pitch < 1)
    rate = next.rate
    near(Math.hypot(rate.pitch, rate.yaw), 1)
    near(rate.roll, 4)
    for (const torque of Object.values(next.torque)) near(torque, 0)
  }
})

test('the same total mass and center with different mass spreads change powered flight', () => {
  function pulse(spread: number) {
    const parts = [-1, 1].map((sign, i) => ({
      type: 'masscomponent',
      name: 'Load',
      id: String(i),
      mass: release.rocket.dryMass / 2,
      length: 0.02,
      offset: 0.4 + sign * spread,
    }))
    const config = { ...release, rocket: { ...release.rocket, parts } }
    const start = initialFrame(config)
    const pulse = step(config, start, { ...idle, yaw: 0.5 })
    const coast = step(config, pulse, idle)
    assert.equal(coast.yaw, 0)
    assert.ok(coast.rotation!.rate.yaw > 0 && coast.direction.z > pulse.direction.z)
    return { pulse, coast }
  }
  const compact = pulse(0)
  const spread = pulse(0.35)
  const a = compact.pulse.rotation!,
    b = spread.pulse.rotation!
  near(a.center, b.center)
  assert.ok(a.inertia.yaw < b.inertia.yaw)
  assert.ok(a.acceleration.yaw > b.acceleration.yaw)
  assert.deepEqual(compact.pulse.velocity, spread.pulse.velocity)
  assert.ok(norm(sub(compact.coast.velocity, spread.coast.velocity)) > 1e-5)
  assert.ok(norm(sub(compact.coast.position, spread.coast.position)) > 1e-7)
})

test('the launcher locks rotation while the burning motor shifts the center and inertia', () => {
  const config = { ...release, launcher: 'tube' as const, windSpeed: 30 }
  const initial = initialFrame(config)
  const rec = new Recorder(config)
  rec.input.roll = 1
  rec.toggle()
  rec.tick(2.5)
  const exit = rec.run.frames.findIndex((f) => !f.onGuide)
  assert.ok(exit > 1)
  for (const f of rec.run.frames.slice(0, exit + 1)) {
    assert.deepEqual(f.direction, initial.direction)
    assert.deepEqual(f.rotation!.rate, zero)
    assert.deepEqual(f.rotation!.torque, zero)
  }
  const free = rec.run.frames[exit + 1]
  assert.ok(free.rotation!.rate.roll > 0)
  const { center, inertia } = massProperties(config, rec.frame.mass)
  near(rec.frame.rotation!.center, center)
  assert.deepEqual(rec.frame.rotation!.inertia, inertia)
  assert.ok(center < initial.rotation!.center && inertia.roll < initial.rotation!.inertia.roll)
})

test('spin persists in drag-free flight after release and is damped in air', () => {
  const config = { ...release, rocket: { ...release.rocket, cd: 0 } }
  const start = initialFrame(config)
  start.rotation!.rate.roll = 1
  let free = start
  for (let i = 1; i <= 100; ++i) {
    free = step(config, free, idle)
    near(free.rotation!.rate.roll, 1)
    near(free.rotation!.torque.roll, 0)
    near(free.bank, (i * DT * 180) / Math.PI)
  }
  const air = step(release, start, idle)
  assert.ok(air.rotation!.rate.roll > 0 && air.rotation!.rate.roll < 1)
  assert.ok(air.rotation!.torque.roll < 0)
})

test('at equal spin and airspeed, shifting mass away from the axis slows the decay', () => {
  function coast(type: 'bodytube' | 'masscomponent') {
    // Same exterior and total mass. A thin tube carries more axial inertia
    // than a solid cylinder of the same radius, length and mass.
    const parts = release.rocket.parts.map((part) =>
      part.type === 'bodytube' ? { ...part, type } : part,
    )
    const cfg = { ...release, rocket: { ...release.rocket, parts } }
    const start = initialFrame(cfg)
    start.rotation!.rate.roll = 5
    return step(cfg, start, idle)
  }
  const tube = coast('bodytube')
  const solid = coast('masscomponent')
  near(tube.mass, solid.mass)
  near(tube.airspeed, solid.airspeed)
  assert.ok(tube.rotation!.inertia.roll > solid.rotation!.inertia.roll)
  assert.ok(tube.rotation!.rate.roll > solid.rotation!.rate.roll)
  assert.ok(tube.bank > solid.bank)
})

test('roll damping integrates squared radius over the surviving rectangular blades', () => {
  const span = 0.08,
    chord = 0.12
  const fin = {
    ...release.rocket.fins[0],
    count: 4,
    points: [
      [0, 0],
      [0, span],
      [chord, span],
      [chord, 0],
    ] as [number, number][],
  }
  const rocket = { ...release.rocket, fins: [fin] }
  const cfg = { ...release, rocket }
  const base = airframe(cfg)
  const r = rocket.diameter / 2
  const meanSquare = r ** 2 + r * span + span ** 2 / 3
  for (const lost of [0, 2, 4]) {
    const start = initialFrame(cfg)
    start.rotation!.rate.roll = 1
    // Opposite losses leave the center on the axis, isolating passive roll.
    const flow = Object.fromEntries(
      [0, 2, 1, 3]
        .slice(0, lost)
        .map((i) => [
          base.blades[i].key,
          { detached: true, detachedAt: 0, stalled: false, efficiency: 1 },
        ]),
    )
    start.finFlow = flow
    const geometry = withFlow(base, flow, DT, start.finReference)
    const projected = 2 * (4 - lost) * span * chord
    const damping =
      start.air!.density *
      start.airspeed *
      (projected * meanSquare + 0.5 * geometry.dragArea * rocket.diameter ** 2)
    const { inertia, rate, torque } = step(cfg, start, idle).rotation!
    near(rate.roll, inertia.roll / (inertia.roll + DT * damping))
    near(torque.roll, -damping * rate.roll)
  }
})

test('roll decays in either direction after the last rate-limited blade reaches neutral', () => {
  const model = preset(
    rockets.find((r) => r.name === 'Nimbus XL')!,
    motors,
  )
  const cfg: Config = {
    ...defaults(),
    ...model,
    control: 'manual',
    windSpeed: 0,
    elevation: 90,
    recovery: 'off',
    finIds: [model.finIds[0]],
    hingePercent: { [model.finIds[0]]: 26 },
  }
  const run = (roll: number) => {
    const rec = new Recorder(cfg)
    rec.toggle()
    rec.tick(0.9)
    rec.input.roll = roll
    rec.tick(0.3)
    const releaseIndex = rec.index
    rec.release()
    rec.tick(0.4)
    const frames = rec.run.frames.slice(releaseIndex)
    const neutral = frames.findIndex((f) => {
      const blades = finLoads(cfg, f).filter((h) => h.active)
      return blades.length === 4 && blades.every((h) => !h.detached && Math.abs(h.angle) < 1e-9)
    })
    assert.ok(neutral > 0)
    const coast = frames.slice(neutral, neutral + 11)
    assert.equal(coast.length, 11)
    for (const [i, frame] of coast.entries()) {
      assert.equal(frame.roll, 0)
      const spin = roll * frame.rotation!.rate.roll
      assert.ok(spin > 0)
      if (i) {
        const previous = coast[i - 1]
        assert.ok(spin < roll * previous.rotation!.rate.roll)
        assert.ok(roll * (frame.bank - previous.bank) > 0)
      }
    }
    return coast.at(-1)!.bank - coast[0].bank
  }
  const clockwise = run(1)
  assert.ok(clockwise > 1)
  near(run(-1), -clockwise)
})

test('a crosswind creates a restoring moment and a parachute acts through its tether', () => {
  const wind = { ...release, windSpeed: 10, windAzimuth: 180 }
  const weathercock = step(wind, initialFrame(wind), idle)
  assert.ok(weathercock.rotation!.torque.yaw < 0)
  const config = { ...release, elevation: 0, airSpeed: 0, recovery: 'single' as const }
  const descending = { ...initialFrame(config), time: 1, velocity: { x: 0, y: -10, z: 0 }, speed: 10 }
  const bare = step(config, descending, idle)
  const suspended = step(config, { ...descending, main: true, deployedAt: 0 }, idle)
  assert.ok(bare.rotation!.torque.pitch > 0 && suspended.rotation!.torque.pitch < 0)
  assert.ok(suspended.direction.y > 0 && suspended.direction.y < 1)
})

function highSpeedPulse(pitch: number, version?: 8 | 18) {
  const cfg = { ...release, airSpeed: 500, airAltitude: 4000 }
  const rec = new Recorder(cfg)
  if (version) rec.run = createRecording(cfg, [], version)
  rec.toggle()
  rec.input.pitch = pitch
  rec.tick(0.2)
  rec.input.pitch = 0
  rec.tick(0.8)
  return rec
}

test('intact fins settle at high airspeed, and v8 replays retain their original response after loss', () => {
  // The original full pulse tears off both pitch blades in the first step.
  const intact = highSpeedPulse(0.1)
  assert.ok(!intact.run.events.some((e) => e.label.endsWith(' detached')))
  const legacy = highSpeedPulse(1, 8)
  const restored = resume(JSON.parse(JSON.stringify(sessionData(legacy, defaultView))), {
    rockets: [release.rocket],
    motors: [release.motor],
  })!.rec
  assert.equal(restored.run.physicsVersion, 8)
  assert.deepEqual(restored.run.frames, legacy.run.frames)
  for (const rec of [intact, legacy]) {
    for (const frame of rec.run.frames) {
      near(norm(frame.direction), 1)
      near(dot(frame.direction, frame.referenceRight), 0)
      if (frame.time >= 0.6) assert.ok(Math.abs(frame.rotation!.rate.pitch) < 0.1)
    }
  }
})

test('loss of pitch stability can turn the body over without frame-to-frame rate reversals', () => {
  const { frames } = highSpeedPulse(1).run
  assert.equal(frames[1].events.filter((e) => e.endsWith(' detached')).length, 2)
  let previous = 0
  for (const f of frames) {
    near(norm(f.direction), 1)
    near(dot(f.direction, f.referenceRight), 0)
    const rate = f.rotation!.rate.pitch
    assert.ok(Number.isFinite(rate))
    assert.ok(previous * rate > -0.9 * Math.PI ** 2)
    previous = rate
  }
  assert.ok(frames.some((f) => Math.abs(f.rotation!.rate.pitch) > Math.PI))
  assert.ok(frames.some((f) => f.time > 0.2 && dot(f.direction, f.velocity) < 0))
  const legacy = highSpeedPulse(1, 18).run.frames
  assert.ok(legacy.some((f) => Math.abs(f.rotation!.rate.pitch) === Math.PI))
  assert.ok(legacy.every((f) => Math.abs(f.rotation!.rate.pitch) <= Math.PI + 1e-12))
})

test('damping on an oblique fin pair leaves motion along the free axis unchanged', () => {
  const damping = { transverse: 50, yaw: 50, cross: 50, roll: 0 }
  const free = integrateRates(symmetric, { pitch: 1, yaw: -1, roll: 0 }, zero, damping, DT)
  near(free.rate.pitch, 1)
  near(free.rate.yaw, -1)
  const damped = integrateRates(symmetric, { pitch: 1, yaw: 1, roll: 0 }, zero, damping, DT)
  near(damped.rate.pitch, 2 / 3)
  near(damped.rate.yaw, 2 / 3)
})

test('v5 flights keep their prescribed roll through restore and upgrade on a new flight', () => {
  const rec = new Recorder(release)
  rec.run = createRecording(release, [], 5)
  rec.input.roll = 1
  rec.toggle()
  rec.tick(0.4)
  near(rec.frame.bank, 72)
  const restored = resume(JSON.parse(JSON.stringify(sessionData(rec, defaultView))), {
    rockets: [release.rocket],
    motors: [release.motor],
  })!.rec
  assert.equal(restored.run.physicsVersion, 5)
  assert.deepEqual(restored.run.frames, rec.run.frames)
  assert.equal(restored.frame.rotation, undefined)
  restored.reset()
  assert.ok(restored.frame.rotation)
  assert.equal(restored.saved[0].physicsVersion, 5)
})

test('v16 preserves its original spin decay when reloaded and switches on a new flight', () => {
  const rec = new Recorder(release)
  rec.run = createRecording(release, [], 16)
  rec.input.roll = 1
  rec.toggle()
  rec.tick(0.2)
  rec.release()
  rec.tick(0.2)
  near(rec.run.frames[20].rotation!.rate.roll, 7.684186445395192)
  near(rec.run.frames[21].rotation!.rate.roll, 1.05446367484767)
  near(rec.frame.bank, 72.76447975057499)
  const restored = resume(JSON.parse(JSON.stringify(sessionData(rec, defaultView))), {
    rockets: [release.rocket],
    motors: [release.motor],
  })!.rec
  assert.equal(restored.run.physicsVersion, 16)
  assert.deepEqual(restored.run.frames, rec.run.frames)
  restored.reset()
  assert.equal(restored.run.physicsVersion, CURRENT_PHYSICS)
  assert.equal(restored.saved[0].physicsVersion, 16)
})
