import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { createRecording, emptyInput, Recorder } from '../flight/recorder.ts'
import { resume, sessionData } from '../flight/cache.ts'
import { defaultView } from '../scene/camera.ts'
import type { Config, FinAxes } from '../types.ts'
import { DT, initialFrame, step } from './index.ts'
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
  const free = step(config, start, idle)
  near(free.rotation!.rate.roll, 1)
  near(free.rotation!.torque.roll, 0)
  near(free.bank, (DT * 180) / Math.PI)
  const air = step(release, start, idle)
  assert.ok(air.rotation!.rate.roll > 0 && air.rotation!.rate.roll < 1)
  assert.ok(air.rotation!.torque.roll < 0)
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

function highSpeedPulse(pitch: number, version?: 8) {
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
    assert.ok(Math.abs(rate) <= Math.PI + 1e-12)
    assert.ok(previous * rate > -0.9 * Math.PI ** 2)
    previous = rate
  }
  assert.ok(frames.some((f) => f.time > 0.2 && dot(f.direction, f.velocity) < 0))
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
