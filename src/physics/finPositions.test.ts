import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { emptyInput } from '../flight/recorder.ts'
import type { Config } from '../types.ts'
import { positionFins } from '../vehicle/finPositions.ts'
import { airframe } from './airframe.ts'
import { finKey } from './fins.ts'
import { initialFrame, step } from './index.ts'
import { finLoads } from './loads.ts'

const base = defaults()
const [tail, trim] = base.rocket.fins
const setup: Config = {
  ...base,
  control: 'manual',
  launcher: 'air',
  airSpeed: 30,
  elevation: 90,
  windSpeed: 0,
  servo: { ...base.servo, model: 'instant' },
  hingePercent: { [tail.id]: 30 },
  finIds: [tail.id],
}

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-10, actual + ' != ' + expected)
}

test('a row shift moves the aerodynamic stations and launch CG exactly once', () => {
  const before = airframe(setup)
  const start = initialFrame(setup)
  const delta = -40
  const moved = { ...setup, ...positionFins(base.rocket, { [tail.id]: delta }) }
  const after = airframe(moved)
  const next = initialFrame(moved)
  const mass = base.rocket.parts.find((p) => p.id === tail.id)!.mass
  assert.equal(start.mass, next.mass)
  near(next.rotation!.center - start.rotation!.center, (delta / 1000) * (mass / start.mass))
  near(next.finReference!, next.rotation!.center)
  near(next.rotation!.inertia.roll, start.rotation!.inertia.roll)
  assert.notEqual(next.rotation!.inertia.pitch, start.rotation!.inertia.pitch)
  near(after.stations[0].offset - before.stations[0].offset, delta / 1000)
  near(after.stations[1].offset, before.stations[1].offset)
  for (const [i, h] of after.hinges.entries()) {
    const old = before.hinges[i]
    assert.equal(h.key, old.key)
    near(h.offset - old.offset, old.fin.id === tail.id ? delta / 1000 : 0)
    near(h.pivot, old.pivot)
  }
  // Reusing the same hinge settings must not keep the shifted geometry in the original run.
  assert.deepEqual(airframe(setup).stations, before.stations)
  assert.deepEqual(initialFrame(setup), start)
})

test('moving a steering row changes angular response for the same initial deflection and load', () => {
  const shifted = { ...setup, ...positionFins(base.rocket, { [tail.id]: -40 }) }
  const input = { ...emptyInput(), yaw: 0.5 }
  const a = step(setup, initialFrame(setup), input)
  const b = step(shifted, initialFrame(shifted), input)
  const [first] = finLoads(setup, a)
  const [moved] = finLoads(shifted, b)
  assert.ok(Math.abs(first.normal) > 0)
  near(first.angle, moved.angle)
  near(first.normal, moved.normal)
  assert.ok(Math.abs(a.rotation!.torque.yaw - b.rotation!.torque.yaw) > 1e-8)
  assert.ok(Math.abs(a.rotation!.rate.yaw - b.rotation!.rate.yaw) > 1e-8)
  assert.notDeepEqual(a.direction, b.direction)
})

test('changing the gap between rows refreshes the wake on an unselected row', () => {
  const config = { ...setup, finIds: [trim.id] }
  const moved = { ...config, ...positionFins(base.rocket, { [trim.id]: 40 }) }
  const input = { ...emptyInput(), roll: 0.5 }
  const key = finKey(tail.id, 1)
  const original = step(config, initialFrame(config), input)
  const shifted = step(moved, initialFrame(moved), input)
  assert.ok(shifted.wake![key].pressureRatio < original.wake![key].pressureRatio)
  assert.deepEqual(step(config, initialFrame(config), input), original)
})
