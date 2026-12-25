import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { createRecording, emptyInput, Recorder } from '../flight/recorder.ts'
import { resume, sessionData } from '../flight/cache.ts'
import { axisReadings } from '../flight/axisReadings.ts'
import { defaultView } from '../scene/camera.ts'
import type { Config, Frame } from '../types.ts'
import { airframe } from './airframe.ts'
import { finKey } from './fins.ts'
import { DT, initialFrame, step } from './index.ts'
import { finLoads } from './loads.ts'
import { add, bodyAxes, dot, norm, scale, sub } from './vector.ts'

const base = defaults()
const [tail, trim] = base.rocket.fins
const idle = emptyInput()
const command = { ...idle, yaw: 0.5 }
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-10, a + ' != ' + b)
function setup(percent: number, model: Config['servo']['model'] = 'rate'): Config {
  return {
    ...base,
    launcher: 'air',
    airSpeed: 40,
    windSpeed: 0,
    elevation: 0,
    control: 'manual',
    servo: { ...base.servo, model, stallTorque: 0.01 },
    hingePercent: { [tail.id]: percent, [trim.id]: 47 },
  }
}

test('a single hinge uses only the actual force on its panel, projected onto its rotation', () => {
  for (const percent of [0, 100]) {
    const cfg = setup(percent, 'instant')
    const fin = { ...tail, count: 1, rotation: 0.42 }
    cfg.rocket = { ...cfg.rocket, fins: [fin] }
    const start = { ...initialFrame(cfg), bank: 31 }
    const end = step(cfg, start, command)
    const [blade] = airframe(cfg).hinges
    const [sample] = finLoads(cfg, end)
    const { pitchAxis, yawAxis } = bodyAxes(
      start.direction,
      cfg.azimuth,
      start.bank,
      start.referenceRight,
    )
    const normal = add(scale(pitchAxis, blade.sin), scale(yawAxis, blade.cos))
    const angle = (sample.angle * Math.PI) / 180
    const force = add(end.steeringForce!, end.crossflow!.force)
    const arm = blade.offset - fin.offset - blade.pivot
    const work =
      arm * (dot(force, normal) * Math.cos(angle) + dot(force, start.direction) * Math.sin(angle))
    near(sample.hingeMoment!, work)
    assert.ok(percent ? work > 0 : work < 0)
    assert.equal(sample.servoLoad, undefined)
  }
})

test('moving the axis changes motion and pressure without multiplying lift at equal steady angles', () => {
  const first = (percent: number, model: Config['servo']['model']) => {
    const cfg = setup(percent, model)
    return step(cfg, initialFrame(cfg), command)
  }
  const front = first(0, 'instant')
  const back = first(100, 'instant')
  near(norm(sub(front.steeringForce!, back.steeringForce!)), 0)
  assert.ok(Math.abs(front.rotation!.torque.yaw - back.rotation!.torque.yaw) > 1e-6)
  const moving = first(0, 'rate')
  const other = first(100, 'rate')
  assert.ok(norm(sub(moving.steeringForce!, other.steeringForce!)) > 1e-6)
  assert.equal(moving.yaw, other.yaw)
  assert.ok(
    norm(sub(step(setup(0), moving, command).velocity, step(setup(100), other, command).velocity)) >
      1e-6,
  )
})

test('opposing load slows or stops one blade without locking another row or delaying assistance', () => {
  for (const rating of [0.01, 0.2]) {
    const cfg = setup(0)
    cfg.servo.stallTorque = rating
    const first = step(cfg, initialFrame(cfg), command)
    const [a] = finLoads(cfg, first)
    near(a.servoLoad!, Math.abs(a.hingeMoment!) / rating)
    const next = step(cfg, first, command)
    const samples = finLoads(cfg, next)
    const travel = cfg.servo.speed * DT
    near(samples[0].angle, a.angle + travel * Math.max(0, 1 - a.servoLoad!))
    assert.ok(samples[0].angle < 2 * travel)
    assert.ok(Math.abs(samples[tail.count].angle) > samples[0].angle)
    assert.ok(axisReadings(cfg, next)[1].applied! < next.yaw)
    const reverse = step(cfg, next, { ...command, yaw: -1 })
    near(finLoads(cfg, reverse)[0].angle, samples[0].angle - travel)
    const release = step(cfg, first, idle)
    near(finLoads(cfg, release)[0].angle, 0)
  }
})

test('a neutral fin carries a crossflow moment and correctly reports the last loaded sample', () => {
  const cfg = { ...setup(0), windSpeed: 5, windAzimuth: 0 }
  const frame = step(cfg, initialFrame(cfg), idle)
  const [a] = finLoads(cfg, frame)
  assert.equal(a.angle, 0)
  assert.equal(a.normal, 0)
  assert.ok(Math.abs(a.hingeMoment!) > 0)
  const key = finKey(tail.id, 1)
  const loss: Frame = {
    ...frame,
    finFlow: { [key]: { detached: true, detachedAt: frame.time, efficiency: 1, stalled: false } },
  }
  assert.equal(finLoads(cfg, loss)[0].hingeMoment, a.hingeMoment)
  const next = step(cfg, loss, command)
  assert.equal(next.hingeMoments?.[key], undefined)
  assert.equal(finLoads(cfg, next)[0].servoLoad, undefined)
  assert.ok(finLoads(cfg, next)[2].servoLoad! > 0)
  const guided = step(cfg, { ...frame, onGuide: true }, command)
  assert.equal(finLoads(cfg, guided)[0].hingeMoment, 0)
  assert.equal(finLoads({ ...cfg, finIds: [trim.id] }, frame)[0].hingeMoment, undefined)
})

test('the delayed actuator and its loads replay deterministically alongside an unchanged v15 flight', () => {
  const cfg = setup(0, 'delay')
  const rec = new Recorder(cfg)
  rec.run = createRecording(cfg, [], 15)
  rec.input.yaw = 1
  rec.toggle()
  rec.tick(0.2)
  const old = rec.run
  const rear = setup(100, 'delay')
  let f = initialFrame(rear, 15)
  for (const stored of old.frames.slice(1)) {
    f = step(rear, f, rec.input, 15)
    assert.deepEqual(f, stored)
    assert.equal(f.hingeMoments, undefined)
  }
  rec.reset(cfg)
  rec.input.yaw = 1
  rec.toggle()
  rec.tick(0.2)
  assert.ok(rec.run.frames.some((frame) => frame.deflections))
  assert.notDeepEqual(rec.frame.position, old.frames.at(-1)!.position)
  const data = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
  const restored = resume(data, { rockets: [cfg.rocket], motors: [cfg.motor] })!.rec
  assert.deepEqual(restored.run, rec.run)
  assert.deepEqual(restored.saved[0], old)
})
