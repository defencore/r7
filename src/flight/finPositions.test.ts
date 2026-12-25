import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rockets, motors } from '../data/examples.ts'
import { defaultView } from '../scene/camera.ts'
import { flightCsv } from '../physics/csv.ts'
import { splitControls } from '../physics/routing.ts'
import { defaults, selectRocket } from './models.ts'
import { Recorder } from './recorder.ts'
import { sessionData, resume } from './cache.ts'

const [tail, trim] = rockets[0].fins
const library = { rockets, motors }

test('changing a row on the pad updates the initial pose and keeps the active setup', () => {
  const config = {
    ...defaults(),
    ...splitControls(tail, trim),
    control: 'manual' as const,
    hingePercent: { [tail.id]: 70 },
  }
  const rec = new Recorder(config)
  const before = rec.frame
  const run = rec.run
  rec.input.yaw = 1
  rec.tick(0.04)
  const angle = rec.controls.yaw
  assert.ok(angle > 0)
  rec.configure({ finShiftMm: { [tail.id]: -75 } })
  assert.equal(rec.run, run)
  assert.equal(rec.controls.yaw, angle)
  assert.equal(rec.input.yaw, 1)
  assert.notEqual(rec.frame.rotation!.center, before.rotation!.center)
  assert.equal(run.config.hingePercent, config.hingePercent)
  assert.equal(run.config.finRouting, config.finRouting)
  assert.equal(run.config.motor, config.motor)
  rec.setAngleMode(true)
  rec.nudge('pitch', 1)
  const aim = rec.input.aim
  rec.configure({ finShiftMm: { [tail.id]: -76 } })
  assert.equal(rec.frame.aim, aim)
  const saved = JSON.parse(JSON.stringify(sessionData(rec, defaultView, library)))
  const copy = resume(saved, library)!.rec
  assert.deepEqual(copy.run.config.rocket, rec.run.config.rocket)
  copy.configure({ motor: motors[1] })
  const same = selectRocket(copy.run.config, rockets[0], library)
  assert.deepEqual(same.rocket, rec.run.config.rocket)
  const other = selectRocket(same, rockets[1], library)
  assert.equal(other.rocket, rockets[1])
  assert.equal(other.finShiftMm, undefined)
  copy.configure({ finShiftMm: undefined })
  assert.equal(copy.run.config.rocket, rockets[0])
})

test('different flights share one original even after the imported model is removed', () => {
  const rocket = { ...rockets[0], id: 'user-rocket' }
  const rec = new Recorder({ ...defaults(), rocket, launcher: 'air', control: 'manual' })
  for (const mm of [-80, 12]) {
    rec.configure({ finShiftMm: { [tail.id]: mm } })
    rec.input.yaw = 0.5
    rec.toggle()
    rec.tick(0.12)
    rec.reset()
    assert.equal(rec.run.config.finShiftMm![tail.id], mm)
  }
  rec.configure({ finShiftMm: undefined })
  const saved = JSON.parse(JSON.stringify(sessionData(rec, defaultView, library)))
  assert.equal(saved.archived.rockets.length, 1)
  assert.deepEqual(saved.archived.rockets[0].fins, rocket.fins)
  const copy = resume(saved, library)!.rec
  assert.equal(copy.saved.length, 2)
  for (const [i, run] of copy.saved.entries()) {
    assert.deepEqual(run.config.rocket.fins, rec.saved[i].config.rocket.fins)
    assert.deepEqual(run.frames, rec.saved[i].frames)
  }
})

test('CSV distinguishes fixed and movable namesakes and preserves the shift sign', async () => {
  const rocket = { ...rockets[0], fins: [tail, { ...trim, name: tail.name, freeform: false }] }
  const rec = new Recorder({ ...defaults(), rocket })
  rec.configure({ finShiftMm: { [tail.id]: -44, [trim.id]: 70 } })
  const data = await flightCsv(rec.run.config, rec.run.frames).text()
  const [header, values] = data
    .replaceAll('"', '')
    .trimEnd()
    .split('\r\n')
    .map((s) => s.split(','))
  assert.equal(values[header.indexOf('Tail fins shift [mm]')], '-44')
  assert.equal(values[header.indexOf('Tail fins (1) shift [mm]')], '70')
})
