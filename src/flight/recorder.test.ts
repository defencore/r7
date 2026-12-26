import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CURRENT_PHYSICS } from '../physics/index.ts'
import { defaultServo } from '../physics/servo.ts'
import { defaultView, restoreView } from '../scene/camera.ts'
import { resume, sessionData } from './cache.ts'
import { defaults } from './models.ts'
import { createRecording, Recorder } from './recorder.ts'

test('rocket markers default on for older sessions and save independently of flight aids', () => {
  const cfg = defaults()
  const library = { rockets: [cfg.rocket], motors: [cfg.motor] }
  const rec = new Recorder(cfg)
  const markers = ['showCG', 'showCP', 'showHinges'] as const
  const view = { ...defaultView, showGuide: true, zoom: 2 }
  const legacy = JSON.parse(JSON.stringify(sessionData(rec, view)))
  for (const key of markers) {
    assert.equal(defaultView[key], true)
    delete legacy.view[key]
  }
  assert.deepEqual(restoreView(resume(legacy, library)!.view), view)
  for (const key of markers) {
    const chosen = { ...view, [key]: false }
    const saved = JSON.parse(JSON.stringify(sessionData(rec, chosen)))
    assert.deepEqual(restoreView(resume(saved, library)!.view), chosen)
  }
})

test('only the old automatic aid preset is switched off once, keeping the flight and camera', () => {
  const cfg = defaults()
  const library = { rockets: [cfg.rocket], motors: [cfg.motor] }
  const rec = new Recorder(cfg)
  rec.toggle()
  rec.tick(0.25)
  const view = {
    ...defaultView,
    zoom: 2,
    showMap: true,
    showFirstPerson: true,
    showGuide: true,
    showTrail: true,
    showLeadPoints: true,
    showWind: true,
  }
  const saved = sessionData(rec, view)
  assert.deepEqual(resume(saved, library)!.view, view)
  delete saved.viewVersion
  const restored = resume(saved, library)!
  assert.deepEqual(restored.view, { ...defaultView, zoom: 2 })
  assert.deepEqual(restored.rec.run.frames, rec.run.frames)
  const custom = { ...view, showTrail: false }
  assert.deepEqual(resume({ ...saved, view: custom }, library)!.view, custom)
  assert.deepEqual(resume(sessionData(restored.rec, view), library)!.view, view)
})

test('telemetry includes peaks skipped at high playback rates and excludes future samples on rewind', () => {
  const rec = new Recorder({ ...defaults(), windSpeed: 4, windAzimuth: 270 })
  rec.rate = 25
  rec.toggle()
  rec.tick(0.4)
  const { frames } = rec.run
  const altitude = Math.max(...frames.map((f) => f.position.y))
  const peaks = {
    altitude,
    altitudeTime: frames.find((f) => f.position.y === altitude)!.time,
    speed: Math.max(...frames.map((f) => f.speed)),
    g: Math.max(...frames.map((f) => f.g)),
    lateralG: Math.max(...frames.map((f) => f.lateralG)),
    fin: Math.max(...frames.map((f) => f.maxFinLoad)),
    range: Math.max(...frames.map((f) => Math.hypot(f.position.x, f.position.z))),
  }
  assert.ok(peaks.altitude > rec.frame.position.y && peaks.speed > rec.frame.speed)
  assert.ok(
    peaks.g > rec.frame.g && peaks.range > Math.hypot(rec.frame.position.x, rec.frame.position.z),
  )
  assert.deepEqual(rec.peaks, peaks)
  rec.seek(0.01)
  assert.deepEqual(rec.peaks, {
    altitude: frames[0].position.y,
    altitudeTime: 0,
    speed: 0,
    g: 1,
    lateralG: frames[0].lateralG,
    fin: 0,
    range: 0,
  })
  rec.seek(rec.latest.time)
  assert.deepEqual(rec.peaks, peaks)
})

test('fin and lateral load peaks follow separate maneuvers only through the replay cursor', () => {
  const rec = new Recorder({ ...defaults(), launcher: 'air', airSpeed: 35, control: 'manual' })
  rec.toggle()
  rec.tick(0.1)
  const initial = rec.peaks
  rec.input.pitch = 1
  rec.tick(0.25)
  rec.input.pitch = 0
  rec.tick(0.15)
  const pitch = rec.peaks
  assert.ok(pitch.lateralG > initial.lateralG && pitch.fin > 0)
  rec.input.roll = 1
  rec.tick(0.3)
  rec.input.roll = 0
  rec.tick(0.2)
  const roll = rec.peaks
  assert.ok(roll.fin > pitch.fin)
  assert.equal(roll.lateralG, pitch.lateralG)
  assert.equal(roll.fin, Math.max(...rec.run.frames.map((f) => f.maxFinLoad)))
  assert.equal(roll.lateralG, Math.max(...rec.run.frames.map((f) => f.lateralG)))
  rec.seek(0.5)
  assert.deepEqual(rec.peaks, pitch)
  rec.seek(0.1)
  assert.deepEqual(rec.peaks, initial)
  rec.seek(1)
  assert.deepEqual(rec.peaks, roll)
})

test('telemetry starts at release and follows the active recording and restored cursor', () => {
  const config = defaults()
  const rec = new Recorder(config)
  rec.toggle()
  rec.tick(2)
  const flight = rec.run
  const peaks = rec.peaks
  rec.reset({ ...config, launcher: 'air', airAltitude: 350, airSpeed: 35 })
  const initial = {
    altitude: 350,
    altitudeTime: 0,
    speed: 35,
    g: 0,
    lateralG: 0,
    fin: 0,
    range: 0,
  }
  assert.deepEqual(rec.peaks, initial)
  rec.toggle()
  rec.tick(1)
  const air = rec.run
  const airPeaks = rec.peaks
  rec.open(flight, 2)
  assert.deepEqual(rec.peaks, peaks)
  rec.open(air)
  assert.deepEqual(rec.peaks, initial)
  const data = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
  const restored = resume(data, { rockets: [config.rocket], motors: [config.motor] })!.rec
  assert.deepEqual(restored.peaks, initial)
  restored.seek(1)
  assert.deepEqual(restored.peaks, airPeaks)
})

function fullHistory() {
  const rec = new Recorder({ ...defaults(), control: 'manual' })
  for (let i = 1; i <= 6; i++) {
    if (i > 1) rec.reset()
    rec.input.power = 1
    rec.toggle()
    rec.tick(0.01)
    rec.input.power = i / 10
    rec.tick(0.01)
  }
  return rec
}

test('seeking the current flight from the log keeps all five saved flights and pending power', () => {
  const rec = fullHistory()
  rec.input.power = 0.8
  rec.open(rec.run, 0.01)
  assert.equal(rec.playing, false)
  assert.equal(rec.frame.time, 0.01)
  assert.equal(rec.controls.power, 1)
  rec.open(rec.run, 0.02)
  assert.equal(rec.controls.power, 0.8)
  assert.deepEqual(
    rec.saved.map((r) => r.id),
    [5, 4, 3, 2, 1],
  )
})

test('switching flights keeps all recordings and resumes with the selected flight’s last power', () => {
  const rec = fullHistory()
  for (const id of [5, 1, 6, 3]) {
    rec.open(
      rec.saved.find((r) => r.id === id)!,
      0.01,
    )
    assert.equal(rec.run.id, id)
    assert.equal(rec.controls.power, 1)
    assert.equal(rec.input.power, id / 10)
    assert.deepEqual([rec.run, ...rec.saved].map((r) => r.id).sort(), [1, 2, 3, 4, 5, 6])
  }
  const data = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
  const { rocket, motor } = rec.run.config
  const restored = resume(data, { rockets: [rocket], motors: [motor] })!.rec
  assert.deepEqual(restored.run, rec.run)
  assert.deepEqual(restored.saved, rec.saved)
  assert.equal(restored.frame.time, 0.01)
  restored.toggle()
  restored.tick(0.02)
  assert.equal(restored.frame.time, 0.03)
  assert.equal(restored.frame.power, 0.3)
})

test('old air releases keep their timing, new releases wait for the actual apex', () => {
  const config = { ...defaults(), launcher: 'air' as const, airSpeed: 0 }
  const library = { rockets: [config.rocket], motors: [config.motor] }
  const rec = new Recorder(config)
  rec.run = createRecording(config, [], 2)
  rec.toggle()
  rec.tick(0.2)
  assert.equal(rec.frame.deployedAt, 0.01)
  const restored = resume(sessionData(rec, defaultView), library)!.rec
  assert.deepEqual(restored.run, rec.run)
  restored.reset()
  restored.toggle()
  restored.tick(10)
  assert.ok(restored.frame.apogee > config.airAltitude + 200)
  assert.ok(restored.frame.deployedAt! > 2)
  assert.equal(restored.run.events.filter((e) => e.label === 'Apogee').length, 1)
  const both = resume(sessionData(restored, defaultView), library)!.rec
  assert.deepEqual(both.run, restored.run)
  assert.deepEqual(both.saved[0], rec.run)
})

test('v2 and v3 recordings retain their original pad, trajectory and landing across reloads', () => {
  const config = defaults()
  const library = { rockets: [config.rocket], motors: [config.motor] }
  for (const [version, height, apogee] of [
    [2, 103.08026181498707, 258.14267067186455],
    [3, 103.08026556022986, 258.14267796814346],
  ]) {
    const rec = new Recorder(config)
    rec.toggle()
    rec.tick(1)
    const data = sessionData(rec, defaultView)
    data.current.version = version
    delete data.current.config.siteAltitude
    delete data.current.config.ground
    delete data.current.config.servo
    const restored = resume(data, library)!.rec
    assert.equal(restored.run.physicsVersion, version)
    assert.equal(restored.run.config.servo.model, 'instant')
    assert.equal(restored.run.frames[0].position.y, 0)
    restored.toggle()
    restored.tick(1)
    assert.ok(Math.abs(restored.frame.position.y - height) < 1e-8)
    restored.tick(120)
    assert.equal(restored.frame.time, 100.25)
    assert.ok(Math.abs(restored.frame.apogee - apogee) < 1e-8)
    const complete = resume(sessionData(restored, defaultView), library)!.rec
    assert.deepEqual(complete.frame, restored.frame)
    complete.reset()
    assert.equal(complete.run.physicsVersion, CURRENT_PHYSICS)
    assert.deepEqual(complete.run.config.servo, defaultServo)
    assert.ok(complete.frame.position.y > 0 && complete.run.config.ground)
    assert.equal(complete.run.config.siteAltitude, 0)
  }
})

test('an unlaunched setup upgrades to the current servo default and keeps explicit choices', () => {
  const config = defaults()
  const library = { rockets: [config.rocket], motors: [config.motor] }
  const data = sessionData(new Recorder(config), defaultView)
  data.current.version = 4
  delete data.current.config.servo
  const rec = resume(data, library)!.rec
  assert.equal(rec.started, false)
  assert.equal(rec.run.physicsVersion, CURRENT_PHYSICS)
  assert.deepEqual(rec.run.config.servo, { model: 'rate', speed: 180, delayMs: 50 })
  const servo = { model: 'instant' as const, speed: 90, delayMs: 100 }
  rec.reset({ ...rec.run.config, servo })
  const restored = resume(sessionData(rec, defaultView), library)!.rec
  restored.reset()
  assert.deepEqual(restored.run.config.servo, servo)
})

test('v4 manual inputs replay instantly, including power changes, even after archiving', () => {
  const config = {
    ...defaults(),
    control: 'manual' as const,
    launcher: 'air' as const,
    airSpeed: 35,
    siteAltitude: 784,
  }
  const library = { rockets: [config.rocket], motors: [config.motor] }
  const rec = new Recorder(config)
  rec.run = createRecording(config, [], 4)
  rec.input.power = 0.6
  rec.input.pitch = 1
  rec.toggle()
  rec.tick(0.2)
  const data = sessionData(rec, defaultView)
  delete data.current.config.servo
  const restored = resume(data, library)!.rec
  assert.deepEqual(restored.run, rec.run)
  assert.equal(restored.run.config.servo.model, 'instant')
  assert.equal(restored.run.frames[0].power, 0.6)
  assert.equal(restored.frame.pitch, 0.6)
  assert.equal(restored.input.power, 0.6)
  restored.input.power = 0.3
  restored.input.pitch = -1
  restored.input.yaw = 0.25
  restored.toggle()
  restored.tick(0.2)
  // Captured from the original v4 integrator after the command reversal.
  assert.ok(Math.abs(restored.frame.position.y - 119.39070264317759) < 1e-8)
  assert.ok(Math.abs(restored.frame.speed - 60.63167054007987) < 1e-8)
  const old = restored.run
  restored.reset({ ...old.config, elevation: 75 })
  assert.deepEqual(restored.run.config.servo, defaultServo)
  assert.equal(restored.run.physicsVersion, CURRENT_PHYSICS)
  const both = resume(sessionData(restored, defaultView), library)!.rec
  assert.deepEqual(both.saved[0], old)
  both.open(both.saved[0], 0.4)
  assert.equal(both.input.power, 0.3)
  const servo = { model: 'delay' as const, speed: 90, delayMs: 100 }
  both.reset({ ...old.config, servo })
  assert.deepEqual(both.run.config.servo, servo)
})

test('rate and delay settings reproduce manual and waypoint motion across a mid-command reload', () => {
  const config = defaults()
  const library = { rockets: [config.rocket], motors: [config.motor] }
  for (const control of ['manual', 'waypoints'] as const) {
    for (const model of ['rate', 'delay'] as const) {
      const servo = { model, speed: 90, delayMs: 100 }
      const rec = new Recorder({ ...config, control, servo, launcher: 'air', airSpeed: 35 })
      rec.input.pitch = 1
      rec.input.power = 0.6
      rec.toggle()
      rec.tick(0.04)
      rec.input.pitch = -1
      rec.tick(0.02)
      const data = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
      const restored = resume(data, library)!.rec
      assert.equal(restored.run.physicsVersion, CURRENT_PHYSICS)
      assert.deepEqual(restored.run, rec.run)
      assert.ok(restored.frame.servo)
      assert.notEqual(restored.frame.pitch, restored.frame.servo.target.pitch)
      if (model === 'delay') assert.equal(restored.frame.pitch, 0)
      restored.input.pitch = -1
      restored.toggle()
      rec.tick(0.3)
      restored.tick(0.3)
      assert.ok(Math.abs(rec.frame.pitch) > 0)
      assert.deepEqual(restored.run.frames, rec.run.frames)
      restored.reset()
      assert.deepEqual(restored.run.config.servo, servo)
      const both = resume(sessionData(restored, defaultView), library)!.rec
      assert.deepEqual(both.saved[0], rec.run)
    }
  }
})

test('preflight servo motion is continuous at release, preserved in the log and frozen while paused', () => {
  const config = defaults()
  const library = { rockets: [config.rocket], motors: [config.motor] }
  for (const launcher of ['air', 'free'] as const) {
    const rec = new Recorder({
      ...config,
      launcher,
      control: 'manual',
      servo: { model: 'delay', speed: 100, delayMs: 30 },
    })
    rec.input.yaw = 1
    rec.rate = 0.5
    rec.tick(0.06)
    assert.equal(rec.frame.time, 0)
    assert.ok(Math.abs(rec.controls.yaw * config.finLimit - 3) < 1e-9)
    rec.input.yaw = -1
    rec.tick(0.01)
    rec.toggle()
    rec.tick(0.02)
    assert.ok(Math.abs(rec.controls.yaw * config.finLimit - 5) < 1e-9)
    rec.tick(0.06)
    rec.pause()
    const frame = rec.frame
    rec.tick(1)
    assert.equal(rec.frame, frame)
    const restored = resume(JSON.parse(JSON.stringify(sessionData(rec, defaultView))), library)!.rec
    assert.deepEqual(restored.run, rec.run)
  }
})

test('aiming the launcher and editing the pivot preserve the servo test, not the recorded motion', () => {
  const cfg = defaults()
  const library = { rockets: [cfg.rocket], motors: [cfg.motor] }
  for (const launcher of ['rail', 'tube'] as const) {
    for (const model of ['instant', 'rate', 'delay'] as const) {
      const rec = new Recorder({
        ...cfg,
        control: 'manual',
        launcher,
        servo: { model, speed: 100, delayMs: 30 },
      })
      const setup = rec.run
      rec.input.yaw = 1
      rec.tick(0.02)
      const initial = rec.controls.yaw
      if (model === 'delay') assert.equal(initial, 0)
      const direction = rec.frame.direction
      rec.configure({ azimuth: 135, elevation: 30 })
      assert.notDeepEqual(rec.frame.direction, direction)
      assert.equal(rec.controls.yaw, initial)
      const hingePercent = { [cfg.finIds[0]]: 0 }
      rec.configure({ hingePercent })
      assert.equal(rec.run, setup)
      assert.equal(rec.input.yaw, 1)
      rec.tick(0.02)
      if (model === 'delay') assert.equal(rec.controls.yaw * cfg.finLimit, 1)
      rec.tick(0.35)
      assert.equal(rec.controls.yaw, 1)
      assert.equal(rec.frame.time, 0)
      assert.equal(rec.frame.yaw, 0)
      assert.equal(rec.frame.maxFinLoad, 0)
      assert.equal(rec.run.inputs.length, 0)
      const reload = () =>
        resume(JSON.parse(JSON.stringify(sessionData(rec, defaultView))), library)!.rec
      const restored = reload()
      assert.equal(restored.controls.yaw, 0)
      assert.equal(restored.run.config.azimuth, 135)
      assert.deepEqual(restored.run.config.hingePercent, hingePercent)
      rec.toggle()
      assert.equal(rec.controls.yaw, 0)
      assert.equal(rec.input.yaw, 1)
      rec.tick(0.02)
      assert.ok(rec.frame.onGuide)
      assert.equal(rec.frame.yaw, 0)
      assert.equal(rec.run.frames[0].servo, undefined)
      rec.reset()
      rec.configure({ hingePercent: { [cfg.finIds[0]]: 95 } })
      const history = reload()
      assert.deepEqual(history.saved[0], setup)
      assert.equal(history.run.config.hingePercent?.[cfg.finIds[0]], 95)
    }
  }
})
