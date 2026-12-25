import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resume, sessionData } from '../flight/cache.ts'
import { motors, rockets } from '../data/examples.ts'
import { defaults, preset } from '../flight/models.ts'
import { emptyInput, Recorder } from '../flight/recorder.ts'
import { defaultView } from '../scene/camera.ts'
import type { Config } from '../types.ts'
import { airframe, density } from './airframe.ts'
import { standardAir } from '../flight/atmosphere.ts'
import { DT, initialFrame, step } from './index.ts'
import { finLoads, finPeaks, loads } from './loads.ts'
import { norm } from './vector.ts'

function release(airSpeed = 40, finLimit = 45): Config {
  const cfg = defaults()
  return {
    ...cfg,
    launcher: 'air',
    airAltitude: 250,
    airSpeed,
    elevation: 0,
    azimuth: 90,
    control: 'manual',
    servo: { ...cfg.servo, model: 'instant' },
    finLimit,
    windSpeed: 0,
    recovery: 'off',
  }
}

const idle = emptyInput()
const full = { ...idle, yaw: 1 }
const mixed = { ...idle, yaw: 0.5, roll: 0.5 }

test('separation weakens steering, adds drag, then clears below the recovery angle', () => {
  const cfg = release()
  const start = initialFrame(cfg)
  const moderate = step(cfg, start, { ...idle, yaw: 20 / cfg.finLimit })
  const stalled = step(cfg, start, full)
  const fins = finLoads(cfg, stalled)
  assert.equal(fins[0].angle, 45)
  assert.ok(fins[0].stalled && !fins[0].detached && fins[0].efficiency < 1)
  assert.ok(!fins[1].stalled && fins[1].efficiency === 1)
  assert.ok(norm(stalled.steeringForce!) < norm(moderate.steeringForce!))
  assert.ok(Math.abs(stalled.rotation!.torque.yaw) < Math.abs(moderate.rotation!.torque.yaw))
  assert.ok(norm(stalled.dragForce!) > norm(moderate.dragForce!))
  assert.deepEqual(
    stalled.events.filter((e) => e.endsWith(' stalled')),
    ['Tail fins · 1 stalled', 'Tail fins · 3 stalled', 'Trim fins · 1 stalled', 'Trim fins · 3 stalled'],
  )
  const held = step(cfg, stalled, full)
  const partial = step(cfg, held, { ...idle, yaw: 0.42 })
  assert.ok(finLoads(cfg, partial)[0].stalled)
  assert.deepEqual([...held.events, ...partial.events], [])
  const recovered = step(cfg, partial, idle)
  assert.equal(recovered.finFlow, undefined)
  assert.equal(recovered.events.filter((e) => e.endsWith(' flow restored')).length, 4)
  assert.ok(finLoads(cfg, stalled)[0].stalled)
  assert.equal(step(cfg, recovered, idle).events.length, 0)
})

test('flow uses local air motion on all blades and actual servo position on active ones', () => {
  const cfg = release(30)
  const wind = { ...cfg, windAzimuth: 180, windSpeed: 25, finIds: cfg.finIds.slice(0, 1) }
  const blown = step(wind, initialFrame(wind), idle)
  assert.ok(finLoads(wind, blown)[0].stalled)
  const tail = ['Tail fins · 1 stalled', 'Tail fins · 3 stalled']
  assert.deepEqual(
    blown.events.filter((e) => e.endsWith(' stalled')),
    [...tail, 'Trim fins · 1 stalled', 'Trim fins · 3 stalled'],
  )
  const fixed = finLoads(wind, blown).filter((fin) => !fin.active && fin.stalled)
  assert.equal(fixed.length, 2)
  assert.ok(fixed.every((fin) => fin.angle === 0 && !fin.detached))
  const legacy = step(wind, initialFrame(wind, 12), idle, 12)
  assert.deepEqual(
    legacy.events.filter((e) => e.endsWith(' stalled')),
    tail,
  )
  assert.equal(legacy.crossflow, undefined)
  assert.equal(step(cfg, initialFrame(cfg), idle).finFlow, undefined)
  const rate = { ...cfg, servo: { ...cfg.servo, model: 'rate' as const } }
  const rec = new Recorder(rate)
  rec.toggle()
  rec.input.yaw = 1
  rec.tick(DT)
  assert.ok(finLoads(rate, rec.frame)[0].angle < 2)
  assert.equal(rec.frame.finFlow, undefined)
  rec.tick(0.25)
  assert.ok(finLoads(rate, rec.frame)[0].stalled)
  const guide = { ...wind, launcher: 'rail' as const }
  assert.equal(step(guide, initialFrame(guide), full).finFlow, undefined)
  const reference = { ...wind, rocket: { ...wind.rocket, cd: 0 } }
  assert.equal(step(reference, initialFrame(reference), full).finFlow, undefined)
})

test('bending overload removes just one blade and its mass after the loaded interval', () => {
  const cfg = release(180, 40)
  const start = initialFrame(cfg)
  const intact = step(cfg, step(cfg, start, idle), idle)
  const peakFrame = step(cfg, start, mixed)
  const failure = step(cfg, peakFrame, mixed)
  const after = step(cfg, failure, mixed)
  assert.ok(!finLoads(cfg, peakFrame)[0].detached)
  assert.ok(finLoads(cfg, peakFrame)[0].overload)
  assert.ok(finLoads(cfg, failure)[0].normal < 0)
  assert.equal(finLoads(cfg, after)[0].overload, undefined)
  assert.deepEqual(
    failure.events.filter((e) => e.endsWith(' detached')),
    ['Tail fins · 1 detached'],
  )
  assert.deepEqual(
    after.events.filter((e) => e !== 'Apogee'),
    [],
  )
  const tail = cfg.rocket.fins[0]
  const bladeMass = cfg.rocket.parts.find((p) => p.id === tail.id)!.mass / tail.count
  assert.ok(Math.abs(intact.mass - failure.mass - bladeMass) < 1e-10)
  assert.ok(after.rotation!.inertia.roll < step(cfg, intact, idle).rotation!.inertia.roll)
  const peak = finPeaks(cfg, [start, peakFrame, failure, after])[0]
  assert.equal(peak.time, DT)
  assert.ok(peak.peak > 0)
  const fins = finLoads(cfg, after)
  assert.ok(fins[0].detached && fins[0].normal === 0 && fins[0].angle === 0)
  assert.ok(fins.some((f) => !f.detached && f.normal !== 0))
  assert.ok(norm(after.steeringForce!) > 0)
  assert.ok(!finLoads(cfg, start)[0].detached)
  const thin = { ...cfg, airAltitude: 15000 }
  assert.ok(!finLoads(thin, step(thin, step(thin, initialFrame(thin), mixed), mixed))[0].detached)
  const fast = release(500)
  assert.equal(step(fast, initialFrame(fast), idle).finFlow, undefined)
})

test('imports lose fins by default and keep them only when loss is explicitly disabled', () => {
  const base = release(450, 20)
  base.finIds = base.finIds.slice(0, 1)
  for (const cfg of [
    { ...base, rocket: { ...base.rocket, importNumber: 1 } },
    { ...base, motor: { ...base.motor, importNumber: 1 } },
  ]) {
    for (const axis of ['pitch', 'yaw', 'roll'] as const) {
      const original = new Recorder(cfg)
      original.toggle()
      original.input[axis] = 1
      original.tick(4 * DT)
      assert.equal(
        original.run.events.filter((e) => e.label.endsWith(' detached')).length,
        axis === 'roll' ? 4 : 2,
      )
      assert.equal(original.frame.maxFinLoad, 0)
      const rec = new Recorder({ ...cfg, simulateFinLoss: false })
      rec.toggle()
      rec.input[axis] = 1
      rec.tick(4 * DT)
      const warnings = rec.run.events.filter((e) => e.label.endsWith(' overload'))
      assert.equal(warnings.length, axis === 'roll' ? 4 : 2)
      assert.ok(warnings.every((e) => e.time === DT))
      assert.ok(finLoads(cfg, rec.frame).some((f) => f.overload && f.normal !== 0))
      assert.ok(!rec.run.events.some((e) => e.label.endsWith(' detached')))
      assert.ok(rec.frame.maxFinLoad > 0)
      assert.ok(Math.abs(rec.frame.rotation!.rate[axis]) > 0.1)
    }
  }
})

test('replay preserves the chosen loss setting and v10 and v11 retain their original defaults', () => {
  const base = release(450, 20)
  const rocket = { ...base.rocket, importNumber: 1 }
  const catalog = { rockets: [rocket], motors: [base.motor] }
  for (const simulateFinLoss of [undefined, false, true]) {
    const cfg = { ...base, rocket, finIds: base.finIds.slice(0, 1), simulateFinLoss }
    const rec = new Recorder(cfg)
    rec.toggle()
    rec.input.yaw = 1
    rec.tick(4 * DT)
    const saved = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
    const restored = resume(saved, catalog)!.rec
    assert.deepEqual(restored.run.frames, rec.run.frames)
    assert.deepEqual(restored.run.events, rec.run.events)
    assert.equal(restored.frame.maxFinLoad === 0, simulateFinLoss !== false)
    if (simulateFinLoss === undefined) {
      saved.current.version = 10
      const old = resume(saved, catalog)!.rec
      assert.equal(old.run.physicsVersion, 10)
      assert.equal(old.run.events.filter((e) => e.label.endsWith(' detached')).length, 2)
      assert.equal(old.frame.maxFinLoad, 0)
      saved.current.version = 11
      const previous = resume(saved, catalog)!.rec
      assert.ok(previous.frame.maxFinLoad > 0)
      assert.equal(previous.run.events.filter((e) => e.label.endsWith(' overload')).length, 2)
    }
  }
})

test('losing the last active set removes steering, fin loads and attachment forces', () => {
  const cfg = release(200, 20)
  cfg.finIds = cfg.finIds.slice(0, 1)
  for (const version of [9, 10] as const) {
    let loss = initialFrame(cfg, version)
    const counts = []
    for (let i = 0; i < 10; i++) {
      loss = step(cfg, loss, { ...idle, roll: 1 }, version)
      const fins = finLoads(cfg, loss).filter((f) => f.active)
      for (const f of fins) {
        if (f.overload) assert.equal(f.detached, f.overload.excessSeconds >= 0.01)
      }
      counts.push(loss.events.filter((e) => e.endsWith(' detached')).length)
    }
    // Slightly denser air at 250 m brings two roots over the limit one
    // tick earlier. The other pair remains active during the last interval.
    assert.deepEqual(counts, [0, 0, 0, 0, 0, 0, 0, 0, ...(version === 9 ? [0, 4] : [2, 2])])
    const after = step(cfg, loss, full, version)
    if (version === 10) {
      assert.ok(loss.rotation!.offset!.down < 0 && loss.rotation!.offset!.right > 0)
      assert.deepEqual(after.rotation!.offset, { right: 0, down: 0 })
    }
    assert.equal(after.maxFinLoad, 0)
    assert.equal(after.finPressure, 0)
    assert.equal(norm(after.steeringForce!), 0)
    assert.ok(loads(cfg, after).find((p) => p.id === cfg.finIds[0])!.force < 1e-10)
    assert.deepEqual(
      after.events.filter((e) => e !== 'Apogee'),
      [],
    )
  }
})

test('replay reproduces lost blades, rewind and new flight restore them, v6 remains intact', () => {
  const cfg = release(180, 40)
  const rec = new Recorder(cfg)
  rec.toggle()
  Object.assign(rec.input, mixed)
  rec.tick(0.2)
  const saved = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
  const restored = resume(saved, { rockets: [cfg.rocket], motors: [cfg.motor] })!.rec
  assert.deepEqual(restored.run.frames, rec.run.frames)
  assert.deepEqual(restored.run.events, rec.run.events)
  restored.seek(0)
  assert.equal(restored.frame.finFlow, undefined)
  restored.seek(DT)
  assert.ok(!finLoads(cfg, restored.frame)[0].detached)
  assert.deepEqual(step(cfg, restored.frame, mixed), rec.run.frames[2])
  restored.seek(2 * DT)
  assert.ok(finLoads(cfg, restored.frame)[0].detached)
  restored.reset()
  assert.equal(restored.frame.finFlow, undefined)
  const legacy = step(cfg, initialFrame(cfg, 6), mixed, 6)
  assert.equal(legacy.finFlow, undefined)
  assert.deepEqual(legacy.events, ['Ignition', 'Air release'])
  const v7 = resume(
    { ...saved, current: { ...saved.current, version: 7 } },
    { rockets: [cfg.rocket], motors: [cfg.motor] },
  )!.rec
  assert.equal(v7.run.physicsVersion, 7)
  assert.deepEqual(v7.run.frames[1], step(cfg, initialFrame(cfg, 7), mixed, 7))
  assert.ok(finLoads(cfg, v7.run.frames[1])[0].detached)
})

test('a marginal one-sample peak clears without damage, even with a rounded imported root', () => {
  const legacy = release(184.1, 20)
  // Keep the upstream row neutral to isolate the calibrated root threshold.
  legacy.finIds = legacy.finIds.slice(0, 1)
  // Hold dynamic pressure fixed across the atmospheric model change.
  const cfg = {
    ...legacy,
    airSpeed:
      legacy.airSpeed * Math.sqrt(density(legacy.airAltitude) / standardAir(legacy.airAltitude).density),
  }
  const first = step(cfg, initialFrame(cfg), full)
  const peak = finLoads(cfg, first)[0].overload!
  assert.ok(peak.moment > peak.limit && peak.moment / peak.limit < 1.001)
  assert.ok(!finLoads(cfg, first)[0].detached)
  assert.equal(step(cfg, first, idle).finFlow, undefined)
  const old = step(legacy, initialFrame(legacy, 7), full, 7)
  assert.ok(finLoads(legacy, old)[0].detached)
  const rounded = release(160, 20)
  rounded.rocket = structuredClone(rounded.rocket)
  rounded.rocket.fins[0].points.at(-1)![1] = 1e-6
  const rec = new Recorder(rounded)
  rec.toggle()
  rec.input.yaw = 1
  rec.tick(0.5)
  assert.ok(!rec.run.events.some((e) => e.label.endsWith(' detached')))
  assert.ok(finLoads(rounded, step(rounded, initialFrame(rounded, 7), full, 7))[0].detached)
})

test('a steady excess integrates per blade, unloading and reversals reset the timer', () => {
  const cfg = release(1, 20)
  cfg.finIds = cfg.finIds.slice(0, 1)
  const blade = airframe(cfg).hinges[0]
  const limit = 12 * blade.rootChord
  const factor =
    0.5 *
    standardAir(cfg.airAltitude).density *
    blade.area *
    0.7 *
    Math.sin(Math.PI / 9) *
    (blade.radius - cfg.rocket.diameter / 2)
  // Hold the flow and attitude fixed to isolate the root response.
  function sample(ratio: number, sign = 1, previous?: ReturnType<typeof initialFrame>) {
    const testCfg = { ...cfg, airSpeed: Math.sqrt((limit * ratio) / factor) }
    const start = { ...initialFrame(testCfg), time: previous?.time ?? 0, finFlow: previous?.finFlow }
    return step(testCfg, start, { ...idle, yaw: sign })
  }
  let frame = sample(1)
  assert.equal(frame.finFlow, undefined)
  for (let i = 0; i < 3; i++) {
    frame = sample(1.25, 1, frame)
    const fin = finLoads(cfg, frame)[0]
    assert.ok(!fin.detached)
    assert.ok(Math.abs(fin.overload!.excessSeconds - (i + 1) * 0.0025) < 1e-12)
  }
  const unloaded = sample(0.99, 1, frame)
  assert.equal(unloaded.finFlow, undefined)
  assert.ok(!finLoads(cfg, sample(1.25, 1, unloaded))[0].detached)
  assert.ok(!finLoads(cfg, sample(1.25, -1, frame))[0].detached)
  assert.ok(finLoads(cfg, sample(1.25, 1, frame))[0].detached)
  assert.ok(finLoads(cfg, sample(2))[0].detached)
})

test('fore and aft blades mix yaw oppositely so roll cannot tear off the unloaded blade', () => {
  const cfg = { ...release(450, 40), ...preset(rockets[2], motors) }
  cfg.finIds = cfg.finIds.slice(1)
  for (const sign of [-1, 1]) {
    const frame = step(cfg, initialFrame(cfg), { ...mixed, yaw: sign * mixed.yaw })
    const active = finLoads(cfg, frame).filter((f) => f.active)
    const loaded = sign === 1 ? 2 : 0
    const neutral = 2 - loaded
    assert.equal(active[neutral].angle, 0)
    assert.equal(active[neutral].normal, 0)
    assert.equal(active[neutral].overload, undefined)
    assert.ok(!active[neutral].detached)
    assert.equal(active[loaded].angle, 40)
    assert.ok(active[loaded].detached)
    assert.equal(active.filter((f) => f.detached).length, 1)
  }
})

test('local crossflow and roll change incidence in the direction of the mounted blade', () => {
  const cfg = { ...release(160, 20), windSpeed: 25, windAzimuth: 0 }
  const first = step(cfg, initialFrame(cfg), full)
  const fins = finLoads(cfg, first)
  assert.ok(fins[0].stalled && !fins[0].detached)
  assert.ok(!fins[4].stalled && !fins[4].detached)
  const slow = release(30, 21)
  const rolling = initialFrame(slow)
  rolling.rotation!.rate.roll = 20
  const withRoll = step(slow, rolling, { ...idle, roll: 1 })
  const againstRoll = step(slow, rolling, { ...idle, roll: -1 })
  assert.ok(!finLoads(slow, withRoll)[0].stalled)
  assert.ok(finLoads(slow, againstRoll)[0].stalled)
})

test('bundled ground launches with ordinary steering retain all blades through burnout', () => {
  for (const rocket of rockets) {
    for (const launcher of ['rail', 'free', 'tube'] as const) {
      const cfg = { ...defaults(), ...preset(rocket, motors), launcher, control: 'manual' as const }
      const rec = new Recorder(cfg)
      rec.toggle()
      for (const input of [idle, full, mixed, { ...idle, roll: -1 }, idle]) {
        Object.assign(rec.input, input)
        rec.tick(0.6)
      }
      assert.ok(rec.run.events.some((e) => e.label === 'Burnout'))
      assert.ok(!rec.run.events.some((e) => e.label.endsWith(' detached')), rocket.name + ' ' + launcher)
    }
  }
})

test('crossing the stall threshold does not produce a step in force, drag or rate', () => {
  const cfg = release()
  // Here the commanded angle must equal local incidence.
  cfg.finIds = cfg.finIds.slice(0, 1)
  const initial = initialFrame(cfg)
  const sample = (angle: number) => step(cfg, initial, { ...idle, yaw: angle / cfg.finLimit })
  const below = sample(21.999)
  const above = sample(22.001)
  assert.ok(!finLoads(cfg, below)[0].stalled && finLoads(cfg, above)[0].stalled)
  assert.ok(Math.abs(norm(above.steeringForce!) - norm(below.steeringForce!)) < 0.001)
  assert.ok(Math.abs(norm(above.dragForce!) - norm(below.dragForce!)) < 0.001)
  assert.ok(Math.abs(above.rotation!.rate.yaw - below.rotation!.rate.yaw) < 0.001)
})

test('nearly spanwise flow cannot transfer the full pressure of a sideways fall to a second pair', () => {
  const cfg = release(80)
  cfg.motor = {
    ...cfg.motor,
    curve: [
      [0, 0],
      [1, 0],
    ],
  }
  function falling(z: number) {
    const velocity = { x: 0, y: -80, z }
    const speed = norm(velocity)
    return step(cfg, { ...initialFrame(cfg), velocity, speed, airspeed: speed }, idle)
  }
  const below = falling(0.99)
  const above = falling(1.01)
  assert.ok(norm(above.dragForce!) > 0)
  assert.ok(Math.abs(norm(above.dragForce!) - norm(below.dragForce!)) < 0.01)
  assert.ok(Math.abs(above.g - below.g) < 0.01)
  assert.ok(Math.abs(above.rotation!.rate.yaw - below.rotation!.rate.yaw) < 0.001)
})
