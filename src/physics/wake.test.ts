import assert from 'node:assert/strict'
import { test } from 'node:test'
import { motors, rockets } from '../data/examples.ts'
import { defaults, preset } from '../flight/models.ts'
import { emptyInput } from '../flight/recorder.ts'
import type { Config, Frame } from '../types.ts'
import { finKey } from './fins.ts'
import { initialFrame, step } from './index.ts'
import { finLoads } from './loads.ts'
import { splitControls } from './routing.ts'
import { add, norm, scale, sub } from './vector.ts'

const model = preset(
  rockets.find((r) => r.name === 'Nimbus XL')!,
  motors,
)
const [tail, trim] = model.rocket.fins
const config: Config = {
  ...defaults(),
  ...model,
  ...splitControls(tail, trim),
  launcher: 'air',
  airSpeed: 35,
  elevation: 90,
  windSpeed: 0,
  control: 'manual',
  finLimit: 30,
  servo: { model: 'instant', speed: 180, delayMs: 0 },
}
const rear = finKey(tail.id, 1)
const front = finKey(trim.id, 1)
const idle = emptyInput()
const mixed = { ...idle, yaw: 0.3, roll: 1 }
function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-10, actual + ' != ' + expected)
}

test('an upstream stall changes pressure, hinge load and steering on aligned downstream fins', () => {
  const start = initialFrame(config)
  const clean = step(config, start, { ...mixed, roll: 0 })
  const attached = step(config, start, { ...mixed, roll: 0.5 })
  const shadow = step(config, start, mixed)
  assert.equal(clean.wake, undefined)
  assert.ok(!attached.finFlow?.[front]?.stalled)
  assert.ok(shadow.finFlow?.[front]?.stalled)
  assert.equal(shadow.wake?.[front], undefined)
  const wake = shadow.wake![rear]
  assert.ok(wake.pressureRatio > 0 && wake.pressureRatio < attached.wake![rear].pressureRatio)
  assert.ok(wake.angle < 0 && wake.normal < 0)
  const [a] = finLoads(config, clean),
    [b] = finLoads(config, shadow)
  assert.equal(a.angle, b.angle)
  assert.ok(!b.stalled)
  near((b.normal / a.normal) * (clean.finPressure / shadow.finPressure), wake.pressureRatio)
  assert.notEqual(a.hingeMoment, b.hingeMoment)
  assert.notEqual(clean.rotation!.torque.yaw, shadow.rotation!.torque.yaw)
  assert.notDeepEqual(clean.velocity, shadow.velocity)
  assert.deepEqual(step(config, start, mixed), shadow)
  assert.equal(start.wake, undefined)
})

test('turning the upstream flow can stall just one downstream blade and mirrors with roll', () => {
  const start = initialFrame(config)
  const input = { ...mixed, yaw: 21.9 / config.finLimit }
  const right = step(config, start, input)
  const left = step(config, start, { ...input, roll: -1 })
  const a = finLoads(config, right),
    b = finLoads(config, left)
  assert.deepEqual(
    a.slice(0, 4).map((h) => h.stalled),
    [false, false, true, false],
  )
  assert.deepEqual(
    b.slice(0, 4).map((h) => h.stalled),
    [true, false, false, false],
  )
  near(right.wake![rear].angle, -left.wake![rear].angle)
  near(a[0].normal, -b[2].normal)
})

test('a neutral or fixed tail feels the turned flow without a spurious steering command', () => {
  const turn = { ...idle, roll: 0.6 }
  const start = initialFrame(config)
  const frame = step(config, start, turn)
  const direct = step(config, initialFrame(config, 17), turn, 17)
  const [h] = finLoads(config, frame)
  assert.equal(h.angle, 0)
  assert.equal(h.normal, 0)
  assert.ok(Math.abs(h.hingeMoment!) > 0)
  assert.ok(
    frame.rotation!.torque.roll > 0 && frame.rotation!.torque.roll < direct.rotation!.torque.roll,
  )
  near(norm(frame.crossflow!.force), 0)
  const fixed: Config = {
    ...config,
    finIds: [trim.id],
    rocket: { ...config.rocket, fins: [{ ...tail, freeform: false }, trim] },
  }
  const passive = step(fixed, initialFrame(fixed), turn)
  assert.deepEqual(passive.wake, frame.wake)
  near(passive.rotation!.torque.roll, frame.rotation!.torque.roll)
  const forwardOnly: Config = {
    ...config,
    finIds: [trim.id],
    finRouting: { [trim.id]: { axes: ['yaw'] } },
  }
  const yaw = step(forwardOnly, initialFrame(forwardOnly), { ...idle, yaw: 0.5 })
  assert.ok(norm(yaw.crossflow!.bySet[0]) > 0)
  near(norm(sub(yaw.crossflow!.bySet.reduce(add), yaw.crossflow!.force)), 0)
})

test('wake follows the axial order, span overlap, lateral drift and distance between rows', () => {
  function sample(cfg: Config) {
    return step(cfg, initialFrame(cfg), mixed)
  }
  const base = sample(config)
  const modify = (patch: Partial<typeof trim>) => ({
    ...config,
    rocket: { ...config.rocket, fins: [tail, { ...trim, ...patch }] },
  })
  const reordered = sample({ ...config, rocket: { ...config.rocket, fins: [trim, tail] } })
  assert.deepEqual(reordered.wake, base.wake)
  near(reordered.rotation!.torque.yaw, base.rotation!.torque.yaw)
  assert.equal(sample(modify({ rotation: Math.PI / 4 })).wake, undefined)
  const farther = sample(modify({ offset: trim.offset - 0.25 }))
  assert.ok(farther.wake![rear].pressureRatio > base.wake![rear].pressureRatio)
  const drift = sample({ ...config, windSpeed: 6, windAzimuth: 180 })
  assert.equal(drift.wake?.[rear], undefined)
  assert.equal(sample({ ...config, launcher: 'rail' }).wake, undefined)
  assert.equal(sample({ ...config, rocket: { ...config.rocket, cd: 0 } }).wake, undefined)
  const start = initialFrame(config)
  assert.equal(step(config, { ...start, velocity: scale(start.velocity, -1) }, mixed).wake, undefined)
})

test('a missing upstream fin casts no wake and a preexisting reading does not persist', () => {
  const initial = initialFrame(config)
  const original = step(config, initial, mixed)
  const missing: Frame = {
    ...initial,
    wake: original.wake,
    finFlow: {
      [front]: { detached: true, detachedAt: 0, stalled: false, efficiency: 0 },
    },
  }
  const partial = step(config, missing, mixed)
  assert.equal(partial.wake?.[rear], undefined)
  assert.ok(partial.wake?.[finKey(tail.id, 3)])
  assert.equal(step(config, missing, idle).wake, undefined)
  assert.ok(original.wake?.[rear])
})

test('the wake follows achieved servo travel, including delay and load', () => {
  const cfg: Config = { ...config, servo: { model: 'delay', speed: 180, delayMs: 20, stallTorque: 0.2 } }
  const request = { ...idle, roll: 1 }
  const first = step(cfg, initialFrame(cfg), request)
  const second = step(cfg, first, request)
  assert.equal(first.wake, undefined)
  assert.equal(second.wake, undefined)
  const third = step(cfg, second, request)
  assert.ok(third.wake![rear].pressureRatio < 1)
  assert.ok(
    third.wake![rear].pressureRatio >
      step(config, initialFrame(config), request).wake![rear].pressureRatio,
  )
  const [receiver] = finLoads(cfg, third)
  assert.equal(receiver.angle, 0)
  assert.ok(receiver.servoLoad! > 0)
  near(receiver.servoLoad!, Math.abs(third.hingeMoments![rear]) / cfg.servo.stallTorque!)

  // Compare the same attitude and command with and without the last
  // interval's opposing hinge moment on the upstream actuator.
  const loaded = step(cfg, third, request)
  const free = step(cfg, { ...third, hingeMoments: { ...third.hingeMoments, [front]: 0 } }, request)
  assert.ok(finLoads(cfg, loaded)[tail.count].angle < finLoads(cfg, free)[tail.count].angle)
  assert.ok(loaded.wake![rear].pressureRatio > free.wake![rear].pressureRatio)
})
