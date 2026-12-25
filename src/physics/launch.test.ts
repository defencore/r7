import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { emptyInput, Recorder } from '../flight/recorder.ts'
import { density, G } from './airframe.ts'
import { initialFrame, step } from './index.ts'
import { groundClearance } from './ground.ts'
import { platformHeight } from './platform.ts'
import { dot, norm, sub } from './vector.ts'

test('horizontal launches leave the raised platform or air release and stop only at terrain', () => {
  for (const launcher of ['rail', 'tube', 'free', 'air'] as const) {
    const config = { ...defaults(), launcher, elevation: 0, windSpeed: 0, airAltitude: 1 }
    const rec = new Recorder(config)
    const start = rec.frame
    assert.equal(start.position.y, launcher === 'air' ? 1 : platformHeight(config.rocket, launcher))
    assert.ok(start.position.y > 0)
    assert.equal(start.speed, launcher === 'air' ? config.airSpeed : 0)
    rec.toggle()
    rec.tick(3)
    assert.ok(rec.frame.landed && rec.frame.position.x > 0 && rec.frame.velocity.y < 0)
    assert.ok(Math.abs(groundClearance(config, rec.frame)) < 1e-9)
    assert.ok(rec.frame.position.y >= 0)
    assert.equal(rec.frame.events.at(-1), 'Touchdown')
    assert.equal(rec.frame.main, false)
    const open = new Recorder({ ...config, ground: false })
    open.toggle()
    open.tick(3)
    assert.ok(!open.frame.landed && open.frame.position.y < 0)
    assert.ok(!open.run.events.some((e) => e.label === 'Touchdown'))
  }
})

test('a guide measures travel from its elevated base and arrests a rollback there', () => {
  for (const launcher of ['rail', 'tube'] as const) {
    const config = { ...defaults(), launcher, windSpeed: 0, elevation: 70, railLength: 0.5 }
    const rec = new Recorder(config)
    const start = rec.frame
    rec.toggle()
    rec.tick(1)
    const i = rec.run.frames.findIndex((f) => !f.onGuide)
    const travel = (j: number) => dot(sub(rec.run.frames[j].position, start.position), start.direction)
    assert.ok(i > 0 && travel(i - 1) < config.railLength && travel(i) >= config.railLength)
    config.motor = {
      ...config.motor,
      curve: [
        [0, 6],
        [0.03, 6],
        [0.04, 0],
      ],
    }
    const weak = new Recorder(config)
    weak.toggle()
    weak.tick(1)
    assert.ok(weak.run.frames.some((f) => f.speed > 0))
    assert.ok(weak.frame.landed && weak.frame.onPad && weak.frame.onGuide)
    assert.equal(weak.frame.speed, 0)
    assert.deepEqual(weak.frame.position, start.position)
    assert.ok(weak.run.events.some((e) => e.label === 'Guide rollback'))
    assert.equal(weak.frame.phase, 'Guide rollback')
    assert.ok(!weak.run.events.some((e) => e.label === 'No liftoff'))
    assert.ok(weak.run.events.some((e) => e.label === 'Liftoff'))
    assert.ok(weak.run.frames.every((f) => f.position.y >= start.position.y))
  }
})

test('site elevation affects density, drag and fin loads, leaving air release height and speed intact', () => {
  const config = defaults()
  config.launcher = 'air'
  config.airSpeed = 40
  config.control = 'manual'
  const input = { ...emptyInput(), yaw: 1 }
  const release = initialFrame(config)
  const sea = step(config, release, input)
  const high = step({ ...config, siteAltitude: 2000 }, release, input)
  assert.equal(release.position.y, config.airAltitude)
  assert.equal(dot(release.velocity, release.direction).toFixed(8), config.airSpeed.toFixed(8))
  assert.ok(norm(high.dragForce!) < norm(sea.dragForce!))
  assert.ok(high.maxFinLoad < sea.maxFinLoad)
  const sameASL = { ...config, airAltitude: config.airAltitude + 2000 }
  assert.deepEqual(step(sameASL, initialFrame(sameASL), input).velocity, high.velocity)
  assert.equal(density(-1e9), density(-1000))
})

test('groundless flight retains gravity and control below zero and ends at the time limit', () => {
  const c = defaults()
  c.launcher = 'air'
  c.airAltitude = 1
  c.elevation = 0
  c.ground = false
  c.recovery = 'off'
  c.control = 'manual'
  c.rocket = { ...c.rocket, cd: 0 }
  c.motor = {
    ...c.motor,
    curve: [
      [0, 0],
      [1, 0],
    ],
  }
  const rec = new Recorder(c)
  rec.toggle()
  rec.tick(1)
  assert.ok(Math.abs(rec.frame.position.y - (1 - G / 2)) < 1e-10)
  assert.ok(step(c, rec.frame, { ...emptyInput(), yaw: 1 }).maxFinLoad > 0)
  rec.tick(600)
  assert.ok(rec.complete && !rec.playing && !rec.frame.landed)
  assert.equal(rec.frame.time, 600)
  assert.ok(Math.abs(rec.frame.position.y - (1 - (G * 600 ** 2) / 2)) < 1e-4)
  assert.deepEqual(rec.frame.events, ['10-minute simulation limit'])
})
