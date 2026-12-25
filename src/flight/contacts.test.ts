import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultView } from '../scene/camera.ts'
import { resume, sessionData } from './cache.ts'
import { touchesBalloon } from './contacts.ts'
import { balloon, defaults } from './models.ts'
import { createRecording, Recorder } from './recorder.ts'

const config = { ...defaults(), windSpeed: 0, elevation: 90 }
const target = { ...balloon(0), id: 'first', speed: 0, east: 0, north: 0, altitude: 25 }
const library = { rockets: [config.rocket], motors: [config.motor] }

test('new and restored launch setups cap balloon speeds at 5000 m/s', () => {
  for (const motion of ['steady', 'random'] as const) {
    const targets = [0, 4999.9, 5000, 5000.1].map((speed, i) => ({ ...balloon(i), motion, speed }))
    const original = structuredClone(targets)
    const expected = [0, 4999.9, 5000, 5000]
    const rec = new Recorder(config, targets)
    assert.deepEqual(
      rec.run.targets.map((t) => t.speed),
      expected,
    )
    const saved = sessionData(rec, defaultView)
    saved.current.targets = targets
    const restored = resume(saved, library)!.rec
    assert.deepEqual(
      restored.run.targets.map((t) => t.speed),
      expected,
    )
    assert.deepEqual(targets, original)
  }
})

test('the speed cap applies on reset without altering an older flight', () => {
  const rec = new Recorder(config, [target])
  rec.toggle()
  rec.tick(0.05)
  const saved = sessionData(rec, defaultView)
  saved.current.targets = [{ ...target, speed: 5100 }]
  const restored = resume(saved, library)!.rec
  assert.equal(restored.run.targets[0].speed, 5100)
  restored.reset()
  assert.equal(restored.run.targets[0].speed, 5000)
  assert.equal(restored.saved[0].targets[0].speed, 5100)
})

test('balloon contact uses the 3D envelope and basket across sample boundaries', () => {
  const point = (x: number, y: number, z = 0, time = 0) => ({
    time,
    position: { x, y: target.altitude + y, z },
    direction: { x: 1, y: 0, z: 0 },
  })
  const pass = (y: number, z = 0) =>
    touchesBalloon(config.rocket, target, point(-20, y, z), point(20, y, z, 0.01))
  assert.ok(pass(3, 6))
  assert.ok(!pass(-5, 6))
  assert.ok(!pass(9, 6))
  assert.ok(!pass(3, 200))
  assert.ok(pass(-9.4))
  assert.ok(!pass(-8))
  assert.ok(!pass(10.1))

  const moving = { ...target, east: -0.4, speed: 80, bearing: 90 }
  const body = { ...point(0, -7.32, 0.4), direction: { x: 0, y: 0, z: 1 } }
  assert.ok(!touchesBalloon(config.rocket, moving, body, body))
  assert.ok(touchesBalloon(config.rocket, moving, body, { ...body, time: 0.01 }))
})

test('the balloon sweep stops at touchdown even when the recorder tick ends later', () => {
  const moving = { ...target, altitude: 10, east: -2, speed: 200, bearing: 90 }
  const direction = { x: 0, y: 0, z: 1 }
  const prev = { direction, time: 0, position: { x: 0, y: 0.05, z: 0 } }
  const end = { direction, time: 0.01, position: { x: 0, y: 0, z: 0 } }
  const landed = { ...end, contactTime: 0.002 }

  assert.ok(touchesBalloon(config.rocket, moving, prev, end))
  assert.ok(!touchesBalloon(config.rocket, moving, prev, landed))
  assert.ok(touchesBalloon(config.rocket, { ...moving, east: -1.25 }, prev, landed))
})

test('contact starts at the nose and is independent of camera and playback rate', () => {
  const other = { ...target, id: 'second', altitude: 40 }
  const play = (rate: number, targets = [target, other]) => {
    const rec = new Recorder(config, targets)
    rec.rate = rate
    rec.toggle()
    rec.tick(2 / rate)
    return rec
  }
  const rec = play(25)
  const hit = rec.run.contacts.get(target.id)!
  assert.equal(rec.run.contacts.size, 2)
  assert.ok(hit.index < rec.run.contacts.get(other.id)!.index)
  const first = rec.run.frames[hit.index]
  assert.equal(hit.time, first.time)
  assert.ok(first.events.includes('Balloon 1 popped'))
  assert.ok(first.position.y < target.altitude - 10)
  assert.ok(first.position.y + config.rocket.length >= target.altitude - 10)
  assert.deepEqual(play(0.05).run.contacts, rec.run.contacts)
  assert.deepEqual(play(1, []).frame, rec.frame)

  rec.seek(hit.time - 0.01)
  const saved = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
  const restored = resume(saved, library)!.rec
  assert.ok(restored.frame.time < hit.time)
  assert.deepEqual(restored.run.contacts, rec.run.contacts)
  restored.toggle()
  restored.tick(0.1)
  assert.equal(restored.run.events.filter((e) => e.label === 'Balloon 1 popped').length, 1)
  restored.reset()
  assert.equal(restored.run.contacts.size, 0)
  assert.deepEqual(restored.saved[0].contacts, rec.run.contacts)
})

test('older cached inputs keep their original axes when continued and saved again', () => {
  const rec = new Recorder({ ...config, control: 'manual', elevation: 56, azimuth: 2, windSpeed: 2 })
  rec.run = createRecording(rec.run.config, [], 2)
  rec.input.legacyAxes = true
  rec.input.yaw = 1
  rec.toggle()
  rec.tick(1)
  rec.input.yaw = 0
  rec.tick(0.2)
  const saved = sessionData(rec, defaultView)
  delete saved.current.version
  saved.current.inputs = saved.current.inputs.map(({ legacyAxes, ...input }) => input)
  const resumed = resume(saved, library)!.rec
  assert.deepEqual(resumed.run, rec.run)
  resumed.toggle()
  resumed.tick(0.1)
  assert.equal(resumed.run.inputs.length, 3)
  assert.equal(resumed.run.inputs[2].legacyAxes, undefined)
  const updated = sessionData(resumed, defaultView)
  assert.equal(updated.current.version, 2)
  assert.deepEqual(resume(updated, library)!.rec.run, resumed.run)
})
