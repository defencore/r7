import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { resume, sessionData } from '../flight/cache.ts'
import { createRecording, emptyInput, Recorder } from '../flight/recorder.ts'
import { defaultView } from '../scene/camera.ts'
import type { Config } from '../types.ts'
import { G } from './airframe.ts'
import { DT, sampleTime, timeAtTick } from './clock.ts'
import { flightCsv } from './csv.ts'
import { groundClearance } from './ground.ts'
import { CURRENT_PHYSICS, initialFrame, step } from './index.ts'
import { massProperties3D } from './inertia.ts'
import { motorProfile } from './motor.ts'
import { centerArm } from './pose.ts'
import { add, norm, sub } from './vector.ts'

const idle = emptyInput()
const base = defaults()
const release: Config = {
  ...base,
  launcher: 'air',
  airAltitude: 100,
  elevation: 0,
  azimuth: 90,
  windSpeed: 0,
  airSpeed: 0,
  recovery: 'off',
}
const catalog = { rockets: [base.rocket], motors: [base.motor] }

test('a rotating tip that dips below the field between two clear poses ends the flight', () => {
  const cfg: Config = {
    ...release,
    airAltitude: 1,
    rocket: { ...base.rocket, cd: 0 },
    motor: {
      ...base.motor,
      curve: [
        [0, 0],
        [1, 0],
      ],
      propellant: 0,
    },
  }
  const f = initialFrame(cfg)
  // The lowest tip passes straight down at the midpoint of this interval.
  f.position.y -= groundClearance(cfg, f) + 0.00005
  f.centerOfMass!.y = f.position.y
  f.apogee = f.releaseAltitude = f.position.y
  f.bank = (-0.15 * 180) / Math.PI
  f.rotation!.rate.roll = 30
  assert.ok(groundClearance(cfg, f) > 0)
  const through = step({ ...cfg, ground: false }, f, idle)
  assert.ok(groundClearance(cfg, through) > 0)
  assert.equal(step(cfg, f, idle, 14).landed, false)
  const result = step(cfg, f, idle)
  assert.equal(result.time, DT)
  assert.ok(result.landed && result.contactTime! > 0 && result.contactTime! < DT / 2)
  assert.ok(Math.abs(groundClearance(cfg, result)) < 1e-10)
  assert.ok(Math.abs(result.velocity.y + G * result.contactTime!) < 1e-10)
  assert.equal(result.events.filter((e) => e === 'Touchdown').length, 1)
  assert.equal(f.rotation!.rate.roll, 30)
  assert.equal(f.landed, false)
})

test('event ordering, contact time and seek targets agree in log, CSV and replay', async () => {
  const cfg: Config = { ...release, airAltitude: 1, airSpeed: 10 }
  const rec = new Recorder(cfg)
  rec.toggle()
  rec.tick(2)
  const { frames, events } = rec.run
  assert.deepEqual(events.slice(0, 3), [
    { time: 0, label: 'Ignition' },
    { time: 0, label: 'Air release' },
    { time: 0, label: 'Apogee' },
  ])
  const last = frames.at(-1)!
  const touchdown = events.find((event) => event.label === 'Touchdown')!
  assert.equal(touchdown.time, last.time)
  assert.equal(timeAtTick(frames, touchdown.time), last.contactTime)
  assert.equal(sampleTime(last), last.contactTime)
  assert.ok(last.contactTime! > frames.at(-2)!.time && last.contactTime! < last.time)
  rec.seek(0)
  rec.seek(touchdown.time)
  assert.equal(rec.frame, last)
  const csv = await flightCsv(cfg, frames).text()
  const rows = csv.trim().split('\r\n')
  assert.equal(rows[1].split(',')[4], '"Ignition | Air release | Apogee"')
  assert.equal(rows[2].split(',')[4], '""')
  const header = rows[0].split(',')
  const final = rows.at(-1)!.split(',')
  assert.equal(final[4], '"Touchdown"')
  assert.equal(Number(final[0]), last.time)
  assert.ok(Math.abs(Number(final[header.indexOf('"contact_time_s"')]) - last.contactTime!) < 1e-9)
  const restored = resume(JSON.parse(JSON.stringify(sessionData(rec, defaultView))), catalog)!.rec
  assert.deepEqual(restored.frame, last)
  assert.deepEqual(restored.run.events, events)
})

test('a freely rotating body falls ballistically at its mass center, with a moving tail', () => {
  const cfg: Config = {
    ...release,
    rocket: { ...base.rocket, cd: 0 },
    motor: {
      ...base.motor,
      curve: [
        [0, 0],
        [1, 0],
      ],
      propellant: 0,
    },
  }
  let f = initialFrame(cfg)
  const center = f.centerOfMass!
  f.rotation!.rate.pitch = 2
  for (let i = 1; i <= 100; i++) {
    f = step(cfg, f, idle)
    const expected = { ...center, y: center.y - (G * f.time ** 2) / 2 }
    assert.ok(norm(sub(f.centerOfMass!, expected)) < 1e-10)
    assert.ok(norm(sub(add(f.position, centerArm(cfg.rocket.length, f, f.rotation!)), expected)) < 1e-10)
  }
  assert.ok(Math.abs(f.position.x) > 0.1)
  assert.ok(f.g < 1e-10)
})

test('the first ground contact stops a nose-first descent, while v13 still stops at the tail', () => {
  const cfg: Config = { ...base, recovery: 'off', windSpeed: 0 }
  for (const version of [13, 14, CURRENT_PHYSICS] as const) {
    const rec = new Recorder(cfg)
    rec.run = createRecording(cfg, [], version)
    rec.toggle()
    rec.tick(60)
    const f = rec.frame
    assert.ok(f.landed && f.direction.y < 0)
    if (version === 13) {
      assert.equal(f.position.y, 0)
      assert.ok(groundClearance(cfg, f) < -0.8)
    } else {
      assert.ok(groundClearance(cfg, rec.run.frames.at(-2)!) > 0)
      assert.ok(Math.abs(groundClearance(cfg, f)) < 1e-9)
      assert.ok(f.position.y > 0 && f.position.y + cfg.rocket.length * f.direction.y >= -1e-10)
    }
    const saved = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
    assert.deepEqual(resume(saved, catalog)!.rec.frame, f)
  }
})

test('an early fin contact cuts off the last interval before the parachute would tear', () => {
  const cfg: Config = {
    ...release,
    airAltitude: 1.32,
    airSpeed: 150,
    recovery: 'single',
    main: { ...base.main, trigger: 'timer', time: 0.6 },
  }
  const rec = new Recorder(cfg)
  rec.toggle()
  rec.tick(1)
  const f = rec.frame,
    prev = rec.run.frames.at(-2)!
  const through = step({ ...cfg, ground: false }, prev, idle)
  assert.ok(prev.main && f.main && !f.mainTorn && through.mainTorn)
  assert.ok(f.contactTime! > prev.time && f.contactTime! < f.time)
  assert.ok(f.position.y > cfg.rocket.diameter / 2 && Math.abs(groundClearance(cfg, f)) < 1e-9)
  assert.ok(groundClearance(cfg, through) < 0)
  assert.equal(f.impulse, motorProfile(cfg.motor).impulse(f.contactTime!))
  const end = massProperties3D(cfg, f.mass, f.finFlow, f.contactTime!)
  assert.ok(norm(sub(add(f.position, centerArm(cfg.rocket.length, f, end)), f.centerOfMass!)) < 1e-9)
})

test('the physical apex is recorded at the highest sample even before recovery is armed', async () => {
  const cfg: Config = {
    ...base,
    launcher: 'air',
    airAltitude: 100,
    airSpeed: 15,
    elevation: 5,
    windSpeed: 0,
  }
  const rec = new Recorder(cfg)
  rec.toggle()
  rec.tick(3)
  const { frames, events } = rec.run
  const peak = frames.reduce((a, b) => (a.position.y > b.position.y ? a : b))
  const burnout = frames.find((f) => f.events.includes('Burnout'))!
  assert.ok(peak.time < burnout.time && !peak.main && !peak.recoveryArmed)
  assert.equal(burnout.main, true)
  assert.ok(!burnout.events.includes('Apogee'))
  assert.deepEqual(
    events.filter((e) => e.label === 'Apogee'),
    [{ time: peak.time, label: 'Apogee' }],
  )
  const csv = await flightCsv(cfg, frames).text()
  const rows = csv.split('\r\n').filter((line) => line.includes('Apogee'))
  assert.equal(rows.length, 1)
  assert.equal(Number(rows[0].split(',')[0]), peak.time)
  const restored = resume(JSON.parse(JSON.stringify(sessionData(rec, defaultView))), catalog)!.rec
  assert.deepEqual(restored.run.events, events)
})

test('a replacement model, selected motor and inactive second fin set survive a replay and new flight', () => {
  const rocket = {
    ...base.rocket,
    id: 'replacement',
    name: 'Imported example',
    length: base.rocket.length + 0.1,
  }
  const motor = { ...base.motor, id: 'replacement-engine', mass: base.motor.mass * 1.2 }
  const cfg: Config = { ...release, rocket, motor, finIds: [rocket.fins[0].id], control: 'manual' }
  const rec = new Recorder(cfg)
  rec.run = createRecording(cfg, [], 13)
  rec.toggle()
  rec.tick(0.4)
  const saved = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
  const restored = resume(saved, { rockets: [base.rocket, rocket], motors: [base.motor, motor] })!.rec
  assert.equal(restored.run.physicsVersion, 13)
  assert.deepEqual(restored.run.frames, rec.run.frames)
  restored.reset()
  assert.equal(restored.run.physicsVersion, CURRENT_PHYSICS)
  assert.equal(restored.run.config.rocket, rocket)
  assert.equal(restored.run.config.motor, motor)
  assert.deepEqual(restored.run.config.finIds, cfg.finIds)
  assert.equal(restored.frame.mass, rocket.dryMass + motor.mass)
  assert.equal(restored.frame.centerOfMass!.x, rocket.length - restored.frame.rotation!.center)
})
