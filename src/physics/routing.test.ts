import assert from 'node:assert/strict'
import { test } from 'node:test'
import { motors, rockets } from '../data/examples.ts'
import { resume, sessionData } from '../flight/cache.ts'
import { defaults, preset, selectRocket } from '../flight/models.ts'
import { emptyInput, Recorder } from '../flight/recorder.ts'
import { defaultView } from '../scene/camera.ts'
import type { Config, FinAxis, Frame } from '../types.ts'
import { airframe } from './airframe.ts'
import { flightCsv } from './csv.ts'
import { mix } from './fins.ts'
import { DT, initialFrame, step } from './index.ts'
import { finLoads } from './loads.ts'
import { mixControls, pairedRouting, routedFraction, splitControls } from './routing.ts'
import { moveFins } from './servo.ts'

const model = preset(
  rockets.find((r) => r.name === 'Nimbus XL')!,
  motors,
)
const [tail, trim] = model.rocket.fins
const idle = emptyInput()
const cfg: Config = {
  ...defaults(),
  ...model,
  ...splitControls(tail, trim),
  launcher: 'air',
  airSpeed: 35,
  elevation: 90,
  windSpeed: 0,
  recovery: 'off',
  control: 'manual',
  servo: { model: 'instant', speed: 100, delayMs: 0 },
}

function angles(config: Config, sample: Frame) {
  return finLoads(config, sample).map((fin) => fin.angle)
}

test('split controls apply only the assigned forces and moments on an intact symmetric model', () => {
  const expected = {
    pitch: [0, 20, 0, -20, 0, 0, 0, 0],
    yaw: [20, 0, -20, 0, 0, 0, 0, 0],
    roll: [0, 0, 0, 0, 20, 20, 20, 20],
  }
  const axes: FinAxis[] = ['pitch', 'yaw', 'roll']
  for (const axis of axes) {
    for (const sign of [1, -1]) {
      const f = step(cfg, initialFrame(cfg), { ...idle, [axis]: sign })
      const loads = finLoads(cfg, f)
      for (const [i, angle] of expected[axis].entries()) {
        assert.equal(loads[i].angle, angle ? sign * angle : 0)
        assert.equal(!!loads[i].normal, !!angle)
      }
      for (const key of axes) {
        const moment = f.rotation!.torque[key]
        assert.ok(key === axis ? sign * moment > 0 : Math.abs(moment) < 1e-10)
      }
    }
  }
})

test('independent inputs retain full selected travel together in flight and in the CSV', async () => {
  const input = { ...idle, pitch: -1, yaw: 1, roll: 1, power: 0.5 }
  const f = step(cfg, initialFrame(cfg), input)
  const expected = [10, -10, -10, 10, 10, 10, 10, 10]
  assert.deepEqual(angles(cfg, f), expected)
  const csv = await flightCsv(cfg, [f]).text()
  const [header, row] = csv
    .trimEnd()
    .replaceAll('"', '')
    .split('\r\n')
    .map((line) => line.split(','))
  const recorded = airframe(cfg).hinges.map((h) =>
    Number(row[header.indexOf(h.label + ' ' + h.index + ' [deg]')]),
  )
  assert.deepEqual(recorded, expected)
})

test('an automatic row shares travel only with its selected axes and defaults retain the original mixer', () => {
  const pair: Config = {
    ...cfg,
    finRouting: {
      [tail.id]: { axes: ['pitch', 'yaw'] },
      [trim.id]: { axes: ['roll'] },
    },
  }
  const input = { ...idle, pitch: 0.6, yaw: 0.8, roll: -1 }
  assert.deepEqual(mixControls(pair, input), { pitch: 0.6, yaw: 0.8, roll: -1, power: 1 })
  assert.deepEqual(
    angles(pair, step(pair, initialFrame(pair), input)).map(Math.round),
    [16, 12, -16, -12, -20, -20, -20, -20],
  )
  const original = { ...cfg, finRouting: undefined }
  assert.deepEqual(mixControls(original, input), mix(input))
  const explicit: Config = { ...cfg, finRouting: { [tail.id]: { axes: ['roll', 'yaw', 'pitch'] } } }
  assert.deepEqual(
    step(explicit, initialFrame(explicit), input),
    step(original, initialFrame(original), input),
  )
})

test('opposite pairs respect mounting rotation, fore/aft reversal, manual direction and off', () => {
  const fin = { ...tail, rotation: Math.PI / 2 }
  assert.deepEqual(pairedRouting(fin).pairs, ['pitch', 'yaw'])
  for (const rotation of [Math.PI / 4, -Math.PI / 4, (3 * Math.PI) / 4]) {
    assert.equal(new Set(pairedRouting({ ...fin, rotation }).pairs).size, 2)
  }
  const custom: Config = {
    ...cfg,
    rocket: { ...cfg.rocket, fins: [fin] },
    finRouting: {
      [fin.id]: { pairs: ['-pitch', 'off'] },
    },
  }
  const readings = (reference: number) =>
    airframe(custom).hinges.map((h) =>
      routedFraction(custom, h, { pitch: 1, yaw: 1, roll: 1 }, reference),
    )
  assert.deepEqual(readings(0), [-1, 0, 1, 0])
  assert.deepEqual(readings(cfg.rocket.length), [1, 0, -1, 0])
  const odd = { ...tail, count: 3 }
  const individual: Config = {
    ...cfg,
    rocket: { ...cfg.rocket, fins: [odd] },
    finRouting: {
      [odd.id]: { pairs: ['roll', '-roll', 'off'] },
    },
  }
  assert.equal(pairedRouting(odd).pairs.length, 3)
  assert.deepEqual(
    angles(individual, step(individual, initialFrame(individual), { ...idle, roll: 1 })),
    [20, -20, 0],
  )
})

test('a reversing pair does not slow an independent row and a loaded servo can still lag', () => {
  const setup: Config = { ...cfg, servo: { ...cfg.servo, model: 'rate' } }
  const geometry = airframe(setup)
  const initial = { ...initialFrame(setup), yaw: 1 }
  const target = { ...idle, yaw: -1, roll: 1 }
  const motion = moveFins(setup, geometry, initial, target, DT, false, { [geometry.hinges[0].key]: 1 })
  assert.equal(motion.yaw, 0.95)
  assert.equal(motion.roll, 0.05)
  assert.deepEqual(angles(setup, { ...initial, ...motion }), [20, 0, -19, 0, 1, 1, 1, 1])
})

test('routing and delayed servo positions stay with the recording across reloads and setup changes', () => {
  const setup: Config = { ...cfg, servo: { ...cfg.servo, model: 'delay', delayMs: 30 } }
  const rec = new Recorder(setup)
  rec.input.yaw = rec.input.roll = 1
  rec.tick(0.05)
  assert.deepEqual(angles(setup, rec.frame), [2, 0, -2, 0, 2, 2, 2, 2])
  rec.toggle()
  rec.tick(0.15)
  rec.release()
  rec.tick(0.05)
  const first = rec.run
  rec.reset()
  rec.configure({
    finRouting: { [tail.id]: { pairs: ['off', '-roll'] }, [trim.id]: { axes: ['pitch', 'yaw'] } },
  })
  const saved = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
  const catalog = { rockets, motors }
  const restored = resume(saved, catalog)!.rec
  assert.deepEqual(restored.saved[0].frames, first.frames)
  assert.deepEqual(restored.saved[0].config.finRouting, cfg.finRouting)
  assert.deepEqual(restored.run.config.finRouting, rec.run.config.finRouting)
  assert.equal(selectRocket(setup, rockets[0], catalog).finRouting, undefined)
})
