import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resume, sessionData } from '../flight/cache.ts'
import { defaults } from '../flight/models.ts'
import { emptyInput, Recorder } from '../flight/recorder.ts'
import { defaultView } from '../scene/camera.ts'
import type { Config } from '../types.ts'
import { airframe } from './airframe.ts'
import { DT, initialFrame, step } from './index.ts'
import { canDeploy } from './recovery.ts'
import { norm } from './vector.ts'

function release(airSpeed: number, siteAltitude = 0): Config {
  const config = defaults()
  return {
    ...config,
    launcher: 'air',
    airSpeed,
    siteAltitude,
    airAltitude: 500,
    elevation: 0,
    windSpeed: 0,
    recovery: 'dual',
    main: { ...config.main, trigger: 'manual' },
    drogue: { ...config.drogue, trigger: 'manual' },
    motor: {
      ...config.motor,
      curve: [
        [0, 0],
        [1, 0],
      ],
    },
  }
}

test('a dip during powered flight leaves recovery armed for the later apogee', () => {
  const config: Config = {
    ...defaults(),
    launcher: 'air',
    airSpeed: 10,
    airAltitude: 250,
    elevation: 3,
    windSpeed: 0,
    control: 'manual',
    servo: { ...defaults().servo, model: 'instant' },
  }
  const rec = new Recorder(config)
  rec.toggle()
  rec.input.pitch = -1
  rec.tick(1)
  rec.input.pitch = 0
  rec.tick(7)
  const frames = rec.run.frames
  const dip = frames.find((f) => f.velocity.y < 0)!
  const burnout = frames.find((f) => f.events.includes('Burnout'))!
  const opening = frames.find((f) => f.main)
  assert.ok(opening)
  assert.ok(dip.thrust > 0 && dip.apogee > dip.releaseAltitude && !dip.recoveryArmed && !dip.main)
  assert.ok(burnout.velocity.y > 0 && !burnout.passedApogee)
  assert.ok(opening.time > burnout.time && opening.velocity.y < 0)
  assert.ok(opening.apogee > burnout.apogee && opening.events.includes('Apogee'))
  assert.deepEqual(
    rec.run.events.filter((e) => e.label === 'Apogee'),
    [{ label: 'Apogee', time: rec.peaks.altitudeTime }],
  )
  assert.ok(rec.peaks.altitudeTime > burnout.time)
})

test('an ongoing descent triggers automatic recovery at burnout while v8 retains its first dip', () => {
  const config: Config = { ...defaults(), launcher: 'air', elevation: 1, windSpeed: 0 }
  const idle = emptyInput()
  const rec = new Recorder(config)
  rec.toggle()
  rec.tick(3)
  const burnout = rec.run.frames.find((f) => f.events.includes('Burnout'))!
  assert.ok(burnout.velocity.y < 0 && burnout.main && burnout.passedApogee)
  assert.deepEqual(burnout.events, ['Burnout', 'Main deployed'])
  const peak = rec.run.events.find((e) => e.label === 'Apogee')!
  assert.equal(peak.time, rec.peaks.altitudeTime)
  assert.ok(peak.time < burnout.time)
  assert.ok(!rec.run.frames.some((f) => f.time < burnout.time && (f.main || f.recoveryArmed)))
  const first = step(config, initialFrame(config, 8), idle, 8)
  const dip = step(config, first, idle, 8)
  assert.ok(dip.thrust > 0 && dip.main && dip.passedApogee)

  const timed: Config = { ...config, main: { ...config.main, trigger: 'timer', time: DT } }
  assert.ok(step(timed, initialFrame(timed), idle).main)
  assert.ok(step(config, initialFrame(config), { ...idle, main: true }).main)
})

test('main failure depends on the load as the canopy inflates, including air density', () => {
  for (const [speed, altitude, torn] of [
    [20, 0, false],
    [90, 0, true],
    [90, 9000, false],
  ] as const) {
    const config = release(speed, altitude)
    config.main = { ...config.main, trigger: 'timer', time: DT }
    const rec = new Recorder(config)
    rec.toggle()
    rec.tick(1)
    assert.equal(!!rec.frame.mainTorn, torn)
    assert.equal(rec.frame.main, !torn)
    const events = rec.run.events.map((e) => e.label)
    assert.equal(events.filter((e) => e === 'Main deployed').length, 1)
    assert.equal(events.filter((e) => e === 'Main parachute torn').length, Number(torn))
    const opening = rec.run.frames[1]
    assert.ok(opening.main && !opening.mainTorn && !opening.canopyLoad)
    if (!torn) {
      assert.ok(rec.frame.canopyDragArea > 0 && rec.frame.canopyLoad! > 0)
      continue
    }
    const failure = rec.run.frames.findIndex((frame) => frame.mainTorn)
    assert.ok(failure > 1)
    const sample = rec.run.frames[failure]
    assert.equal(sample.deployedAt, undefined)
    const totalArea = airframe(config).dragArea + sample.canopyDragArea
    const load = (norm(sample.dragForce!) * sample.canopyDragArea) / totalArea
    assert.ok(load > 0 && Math.abs(load - sample.canopyLoad!) < 1e-9)
    const after = rec.run.frames[failure + 1]
    assert.equal(after.canopyDragArea, 0)
    assert.ok(!after.canopyLoad && !after.main)
    assert.ok(norm(after.dragForce!) < load)
    rec.seek(0.01)
    assert.ok(rec.frame.main && !rec.frame.mainTorn)
    rec.seek(1)
    assert.ok(rec.frame.mainTorn && !rec.frame.main)
    rec.reset()
    assert.ok(canDeploy(config, rec.frame, 'main'))
  }
})

test('drogue overload leaves the main available but retired stages cannot redeploy', () => {
  const config = release(150)
  const rec = new Recorder(config)
  rec.toggle()
  rec.input.drogue = true
  rec.tick(0.3)
  assert.ok(rec.frame.drogueTorn && !rec.frame.drogue)
  assert.ok(!canDeploy(config, rec.frame, 'drogue') && canDeploy(config, rec.frame, 'main'))
  rec.input.drogue = true
  rec.tick(DT)
  assert.ok(!rec.frame.drogue)
  rec.input.main = true
  rec.tick(DT)
  assert.ok(rec.frame.main && rec.frame.drogueTorn)
  rec.tick(0.5)
  assert.ok(rec.frame.mainTorn && rec.frame.drogueTorn)
  rec.input.main = rec.input.drogue = true
  rec.tick(DT)
  assert.ok(!rec.frame.main && !rec.frame.drogue)
  assert.deepEqual(
    rec.run.events.map((e) => e.label).filter((e) => /deployed|torn/.test(e)),
    ['Drogue deployed', 'Drogue parachute torn', 'Main deployed', 'Main parachute torn'],
  )
  const saved = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
  const restored = resume(saved, { rockets: [config.rocket], motors: [config.motor] })!.rec
  assert.deepEqual(restored.run.frames, rec.run.frames)
  assert.deepEqual(restored.run.events, rec.run.events)
})

test('a superseded drogue cannot reopen if the main tears, while v6 stays intact', () => {
  const config = release(150)
  for (const version of [6, 7] as const) {
    let frame = initialFrame(config, version)
    frame = step(config, frame, { ...emptyInput(), drogue: true }, version)
    assert.ok(frame.drogue)
    frame = step(config, frame, { ...emptyInput(), main: true }, version)
    assert.ok(frame.main && !frame.drogue)
    for (let i = 0; i < 60; ++i) {
      frame = step(config, frame, { ...emptyInput(), drogue: true }, version)
      assert.ok(!frame.drogue)
    }
    assert.equal(frame.main, version === 6)
    assert.equal(!!frame.mainTorn, version === 7)
    assert.ok(!canDeploy(config, frame, 'drogue') && !canDeploy(config, frame, 'main'))
  }
})
