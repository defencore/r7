import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DT } from '../physics/index.ts'
import { angleReadings } from '../physics/angles.ts'
import { flightCsv } from '../physics/csv.ts'
import { add, bearing, bodyAxes, cross, dot, norm, scale, sub } from '../physics/vector.ts'
import { defaultView } from '../scene/camera.ts'
import type { Vec } from '../types.ts'
import { resume, sessionData } from './cache.ts'
import { defaults } from './models.ts'
import { createRecording, Recorder } from './recorder.ts'

function manual() {
  return new Recorder({
    ...defaults(),
    control: 'manual',
    launcher: 'air',
    airSpeed: 40,
    windSpeed: 0,
    elevation: 37,
    azimuth: 137,
  })
}

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`)
}

// Measure the actual arc between two nose directions, including near vertical.
function degrees(a: Vec, b: Vec) {
  return (Math.atan2(norm(cross(a, b)), dot(a, b)) * 180) / Math.PI
}

function checkCapture(rec: Recorder) {
  const target = rec.angleTarget
  assert.ok(target)
  near(norm(sub(target.direction, rec.frame.direction)), 0)
  near(norm(sub(target.referenceRight, rec.frame.referenceRight)), 0)
  near(target.bank, rec.frame.bank)
}

function reload(rec: Recorder) {
  const { rocket, motor } = rec.run.config
  const data = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
  return resume(data, { rockets: [rocket], motors: [motor] })!.rec
}

test('manual control starts with direct fin commands', () => {
  const rec = manual()
  assert.equal(rec.angleTarget, undefined)
  rec.toggle()
  rec.input.yaw = 1
  rec.tick(DT)
  assert.ok(rec.frame.yaw > 0)
  assert.equal(rec.frame.aim, undefined)
})

test('Hold here requests zero deflection at capture in crosswind and v12 replays retain drift', () => {
  const cfg = { ...manual().run.config, azimuth: 0, elevation: 0, windAzimuth: 90, windSpeed: 5 }
  for (const legacy of [false, true]) {
    const rec = new Recorder(cfg)
    if (legacy) rec.run = createRecording(cfg, [], 12)
    rec.setAngleMode(true)
    checkCapture(rec)
    rec.toggle()
    rec.tick(DT)
    const { target } = rec.frame.servo!
    near(target.pitch, 0)
    near(target.roll, 0)
    if (legacy) assert.ok(target.yaw > 0.4)
    else {
      near(target.yaw, 0)
      near(rec.frame.maxFinLoad, 0)
    }
    assert.deepEqual(reload(rec).run.frames, rec.run.frames)
  }
})

test('a held target along the airflow still corrects nose error without adding airspeed', () => {
  const angle = (10 * Math.PI) / 180
  const cfg = { ...manual().run.config, azimuth: 0, elevation: 0, windAzimuth: 270 }
  cfg.windSpeed = cfg.airSpeed * Math.tan(angle)
  const rec = new Recorder(cfg)
  rec.setAngleMode(true)
  rec.setAngleStep(600)
  rec.nudge('yaw', 1)
  const relative = sub(rec.frame.velocity, scale(bearing(cfg.windAzimuth), cfg.windSpeed))
  near(degrees(relative, rec.angleTarget!.direction), 0)
  near(degrees(rec.frame.direction, rec.angleTarget!.direction), 10)
  rec.toggle()
  rec.tick(DT)
  near(rec.frame.servo!.target.yaw, 4 * Math.sin(angle))
  assert.ok(rec.frame.yaw > 0)
  const steered = add(relative, scale(rec.frame.steeringForce!, DT / rec.frame.loadMass))
  near(norm(steered), norm(relative))
})

test('sixty 1′ pitch-up requests accumulate to 1° without moving the rocket on key press', () => {
  const rec = manual()
  const { azimuth, elevation } = rec.run.config
  const start = structuredClone(rec.frame)
  rec.setAngleMode(true)
  rec.setAngleStep(1)
  rec.nudge('pitch', -1)
  near(degrees(start.direction, rec.angleTarget!.direction), 1 / 60)
  assert.ok(rec.angleTarget!.direction.y > start.direction.y)
  for (let i = 1; i < 60; i++) rec.nudge('pitch', -1)
  near(degrees(rec.angleTarget!.direction, bearing(azimuth, elevation + 1)), 0)
  rec.setAngleStep(60)
  rec.nudge('pitch', -1)
  near(degrees(rec.angleTarget!.direction, bearing(azimuth, elevation + 2)), 0)
  assert.deepEqual(rec.frame.direction, start.direction)
  assert.equal(rec.frame.bank, start.bank)
  rec.toggle()
  rec.tick(DT)
  assert.ok(rec.frame.pitch < 0)
  assert.deepEqual(rec.frame.aim, rec.angleTarget)
})

test('yaw follows the banked right axis and hold captures the current airborne attitude', () => {
  const rec = manual()
  rec.toggle()
  rec.input.roll = 1
  rec.tick(0.2)
  rec.release()
  const { direction, referenceRight, bank } = rec.frame
  assert.ok(bank > 0)
  const { yawAxis, pitchAxis } = bodyAxes(direction, rec.run.config.azimuth, bank, referenceRight)
  rec.setAngleMode(true)
  checkCapture(rec)
  rec.setAngleStep(60)
  rec.nudge('yaw', 1)
  const right = rec.angleTarget!.direction
  near(degrees(direction, right), 1)
  near(dot(right, yawAxis), Math.sin(Math.PI / 180))
  near(dot(right, pitchAxis), 0)
  rec.nudge('roll', -1)
  // The target wraps at ±180°, while the recorded bank counts complete turns.
  near(rec.angleTarget!.bank, angleReadings({ direction, bank: bank - 1 }).roll)
  near(degrees(right, rec.angleTarget!.direction), 0)
  assert.equal(rec.frame.bank, bank)
  rec.tick(0.05)
  rec.holdCurrent()
  checkCapture(rec)
  assert.equal(rec.angleTarget!.stepMinutes, 60)
})

test('release and pause preserve the held target, including across reload and replay', () => {
  const rec = manual()
  rec.setAngleMode(true)
  rec.setAngleStep(60)
  rec.nudge('roll', 1)
  const first = structuredClone(rec.angleTarget)
  rec.toggle()
  rec.tick(0.1)
  assert.ok(rec.frame.bank > 0)
  rec.release()
  rec.tick(0.1)
  rec.pause()
  assert.deepEqual(rec.angleTarget, first)
  for (const frame of rec.run.frames.slice(1)) assert.deepEqual(frame.aim, first)
  rec.nudge('yaw', -1)
  const second = structuredClone(rec.angleTarget)
  assert.notDeepEqual(second, first)
  rec.toggle()
  rec.tick(0.1)
  rec.seek(0.1)
  assert.deepEqual(rec.angleTarget, first)
  assert.deepEqual(rec.frame.aim, first)
  assert.deepEqual(rec.latest.aim, second)

  const restored = reload(rec)
  assert.deepEqual(restored.angleTarget, first)
  assert.deepEqual(restored.run.frames, rec.run.frames)
  restored.toggle()
  restored.tick(0.2)
  assert.deepEqual(restored.angleTarget, second)
  restored.tick(DT)
  assert.deepEqual(restored.frame.aim, second)
})

test('switching between direct and held control is recorded even with untouched sticks', () => {
  const rec = manual()
  rec.toggle()
  rec.tick(DT)
  rec.setAngleMode(true)
  rec.tick(DT)
  const held = structuredClone(rec.frame.aim)
  assert.ok(held)
  rec.setAngleMode(false)
  assert.equal(rec.angleTarget, undefined)
  rec.tick(DT)
  const restored = reload(rec)
  assert.deepEqual(
    restored.run.frames.slice(1).map((f) => f.aim),
    [undefined, held, undefined],
  )
})

test('reset keeps angle mode and step but captures the new launch direction and bank', () => {
  const rec = manual()
  rec.setAngleMode(true)
  rec.setAngleStep(1)
  rec.nudge('roll', 1)
  rec.nudge('pitch', -1)
  rec.toggle()
  rec.tick(0.1)
  rec.reset({ ...rec.run.config, elevation: 90, azimuth: 284 })
  checkCapture(rec)
  assert.equal(rec.angleTarget!.stepMinutes, 1)
  rec.nudge('yaw', -1)
  near(degrees(rec.frame.direction, rec.angleTarget!.direction), 1 / 60)
  assert.ok(dot(rec.angleTarget!.direction, rec.frame.referenceRight) < 0)
})

test('a held angle request leaves fins neutral on the rail and inside the tube', () => {
  for (const launcher of ['rail', 'tube'] as const) {
    const rec = new Recorder({ ...defaults(), control: 'manual', launcher })
    rec.setAngleMode(true)
    rec.setAngleStep(60)
    rec.nudge('yaw', 1)
    rec.toggle()
    rec.tick(0.03)
    for (const frame of rec.run.frames.slice(1)) {
      assert.ok(frame.onGuide)
      assert.deepEqual(frame.aim, rec.angleTarget)
      assert.deepEqual([frame.pitch, frame.yaw, frame.roll, frame.maxFinLoad], [0, 0, 0, 0])
    }
  }
})

test('after release the simulated attitude follows a held step over multiple ticks', () => {
  for (const axis of ['pitch', 'yaw', 'roll'] as const) {
    const rec = manual()
    rec.reset({ ...rec.run.config, elevation: 90 })
    rec.input.power = 0.1
    rec.setAngleMode(true)
    rec.nudge(axis, 1)
    rec.release()
    rec.toggle()
    const error = () =>
      axis === 'roll'
        ? Math.abs(rec.frame.bank - rec.angleTarget!.bank)
        : degrees(rec.frame.direction, rec.angleTarget!.direction)
    near(error(), 1)
    rec.tick(0.1)
    const first = error()
    assert.ok(first > 0 && first < 1)
    rec.tick(0.4)
    assert.ok(error() < first)
    rec.setAngleMode(false)
    assert.equal(rec.input.power, 0.1)
  }
})

test('manual CSV distinguishes angle steps, a vertical heading, and direct control', async () => {
  const rec = manual()
  rec.reset({ ...rec.run.config, elevation: 90, azimuth: 0 })
  rec.setAngleMode(true)
  rec.setAngleStep(1)
  rec.toggle()
  rec.nudge('pitch', 1)
  rec.tick(DT)
  rec.setAngleMode(false)
  rec.tick(DT)
  const csv = await flightCsv(rec.run.config, rec.run.frames).text()
  const [header, ...rows] = csv
    .trim()
    .split('\r\n')
    .map((row) => row.replaceAll('"', '').split(','))
  const column = (name: string) => rows.map((row) => row[header.indexOf(name)])
  assert.deepEqual(column('manual_mode'), ['angle', 'angle', 'fins'])
  assert.deepEqual(column('angle_step_arcmin'), ['1', '1', ''])
  assert.deepEqual(column('target_heading_deg'), ['', '0', ''])
  assert.ok(Math.abs(Number(column('target_pitch_deg')[1]) - (90 - 1 / 60)) < 1e-7)
})
