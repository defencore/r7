import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Config, Frame } from '../types.ts'
import { resume, sessionData } from '../flight/cache.ts'
import { defaults } from '../flight/models.ts'
import { createRecording, emptyInput, Recorder } from '../flight/recorder.ts'
import { defaultView } from '../scene/camera.ts'
import { CURRENT_PHYSICS, DT, initialFrame, step, type PhysicsVersion } from './index.ts'
import { motorProfile } from './motor.ts'
import { add, dot, norm, scale, sub, transportRight, unit, zero } from './vector.ts'

const idle = emptyInput()
function flight(cfg: Config, seconds: number, version: PhysicsVersion = CURRENT_PHYSICS) {
  const rec = new Recorder(cfg)
  rec.run = createRecording(cfg, [], version)
  rec.toggle()
  rec.tick(seconds)
  return rec
}

test('centering, deselecting or disabling controls leaves the same passive flight in wind', () => {
  const cfg = { ...defaults(), windSpeed: 10 }
  const manual = { ...cfg, control: 'manual' as const }
  const free = flight(cfg, 3)
  assert.ok(free.run.events.some((e) => e.label.endsWith(' stalled')))
  for (const finIds of [cfg.finIds, cfg.finIds.slice(0, 1), []]) {
    const other = flight({ ...manual, finIds }, 3)
    assert.deepEqual(other.run.events, free.run.events)
    for (const [i, f] of free.run.frames.entries()) {
      const g = other.run.frames[i]
      assert.deepEqual(g.position, f.position)
      assert.deepEqual(g.velocity, f.velocity)
      assert.deepEqual(g.direction, f.direction)
      assert.deepEqual(g.finFlow, f.finFlow)
    }
  }
  // The saved version must keep its original active-only stall behavior.
  const a = flight(cfg, 3, 12).frame
  const b = flight(manual, 3, 12).frame
  assert.ok(norm(sub(a.position, b.position)) > 4)
})

test('opposite nose offsets curve the coasting path symmetrically without steering', () => {
  const cfg: Config = { ...defaults(), elevation: 65, windSpeed: 0, recovery: 'off' }
  const base = flight(cfg, 2.2).frame
  assert.equal(base.phase, 'Coasting')
  const forward = unit(base.velocity, base.direction)
  const right = transportRight(base.referenceRight, base.direction, forward)
  function drift(degrees: number, version: PhysicsVersion = CURRENT_PHYSICS) {
    const angle = (degrees * Math.PI) / 180
    const direction = add(scale(forward, Math.cos(angle)), scale(right, Math.sin(angle)))
    let f: Frame = {
      ...base,
      direction,
      referenceRight: transportRight(right, forward, direction),
      rotation: { ...base.rotation!, rate: { pitch: 0, yaw: 0, roll: 0 } },
    }
    for (let i = 0; i < 20; i++) {
      const prev = f
      f = step(cfg, prev, idle, version)
      assert.equal(f.thrust, 0)
      assert.equal(norm(f.steeringForce!), 0)
      if (version >= 13 && degrees) {
        const { force, bySet } = f.crossflow!
        assert.ok(dot(force, prev.velocity) <= 0)
        assert.ok(Math.abs(dot(force, prev.direction)) < 1e-9)
        assert.deepEqual(bySet.reduce(add, zero()), force)
      }
    }
    return dot(sub(f.position, base.position), right)
  }
  const left = drift(-10),
    positive = drift(10)
  assert.ok(left < 0 && positive > 0.01)
  assert.ok(Math.abs(positive + left) < 1e-9)
  assert.ok(Math.abs(drift(0)) < 1e-9)
  assert.ok(Math.abs(drift(10, 12) - drift(-10, 12)) < 1e-9)
})

test('an open guide holds the axis while crosswind contributes drag, a tube screens the wind', () => {
  for (const launcher of ['rail', 'tube'] as const) {
    const cfg = { ...defaults(), launcher, railLength: 10, elevation: 90, windSpeed: 0, windAzimuth: 0 }
    const calm = flight(cfg, 0.2).frame
    const gust = flight({ ...cfg, windSpeed: 30 }, 0.2).frame
    assert.ok(gust.onGuide && !gust.onPad)
    assert.ok(norm(sub(gust.velocity, scale(gust.direction, gust.speed))) < 1e-9)
    if (launcher === 'tube') {
      assert.deepEqual(gust.velocity, calm.velocity)
      assert.deepEqual(gust.dragForce, calm.dragForce)
    } else {
      assert.ok(gust.speed < calm.speed)
      assert.ok(gust.dragForce!.z < 0 && gust.dragForce!.y < calm.dragForce!.y)
      assert.ok(Math.abs(gust.dragForce!.z / gust.dragForce!.y - 30 / gust.speed) < 1e-9)
    }
  }
})

test('v13 tail touchdown stops impulse, canopy opening and overload inside the last recording interval', () => {
  const base = defaults()
  const cfg: Config = {
    ...base,
    launcher: 'air',
    airAltitude: 1.21,
    airSpeed: 150,
    elevation: 0,
    windSpeed: 0,
    main: { ...base.main, trigger: 'timer', time: 0.6 },
  }
  const rec = flight(cfg, 1, 13)
  const last = rec.frame
  const prev = rec.run.frames.at(-2)!
  assert.ok(prev.main && last.main && !last.mainTorn)
  assert.deepEqual(last.events, ['Touchdown'])
  assert.equal(last.time, 0.66)
  assert.equal(last.position.y, 0)
  const contact = last.contactTime!
  assert.ok(contact > prev.time && contact < last.time)
  const model = motorProfile(cfg.motor)
  assert.equal(last.impulse, model.impulse(contact))
  assert.ok(last.impulse < model.impulse(last.time))
  const dt = contact - prev.time
  assert.ok(Math.abs(prev.position.y + 0.5 * dt * (prev.velocity.y + last.velocity.y)) < 1e-7)
  assert.ok(norm(sub(sub(last.velocity, prev.velocity), scale(last.acceleration, dt))) < 1e-9)
  const continuation = step({ ...cfg, ground: false }, prev, idle, 13)
  assert.ok(continuation.position.y < 0 && continuation.mainTorn)
  assert.ok(continuation.canopyLoad! > last.canopyLoad!)
  assert.ok(continuation.speed < last.speed)

  for (const recording of [rec, flight(cfg, 1, 12)]) {
    const data = JSON.parse(JSON.stringify(sessionData(recording, defaultView)))
    const replay = resume(data, { rockets: [cfg.rocket], motors: [cfg.motor] })!.rec
    assert.deepEqual(replay.run.frames, recording.run.frames)
    assert.equal(replay.frame.time, replay.index * DT)
    if (replay.run.physicsVersion === 12) assert.equal(replay.frame.contactTime, undefined)
  }
})
