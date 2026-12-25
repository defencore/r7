import assert from 'node:assert/strict'
import { test } from 'node:test'
import { finKey } from '../physics/fins.ts'
import { initialFrame } from '../physics/index.ts'
import { airframe } from '../physics/airframe.ts'
import { finLoads, finPeaks, maxFinLoad } from '../physics/loads.ts'
import { splitControls } from '../physics/routing.ts'
import type { Config } from '../types.ts'
import { axisReadings } from './axisReadings.ts'
import { defaults } from './models.ts'

const base = defaults()
const [tail, trim] = base.rocket.fins
const config: Config = { ...base, control: 'manual', finIds: [tail.id] }
const both = { ...config, finIds: [tail.id, trim.id] }
const detached = { detached: true, detachedAt: 0.1, stalled: false, efficiency: 1 }
const neutral = { pitch: 0, yaw: 0, roll: 0 }

test('a missing pair hides only its applied axis and preserves requested input and last load', () => {
  const frame = {
    ...initialFrame(config),
    time: 0.1,
    yaw: 1,
    finPressure: 1,
    servo: { target: { ...neutral, yaw: -0.5 } },
    finFlow: { [finKey(tail.id, 1)]: detached, [finKey(tail.id, 3)]: detached },
  }
  const rows = axisReadings(config, frame)
  assert.deepEqual(
    rows.map((row) => row.applied),
    [0, undefined, 0],
  )
  assert.match(rows[1].reason!, /yaw/)
  assert.equal(rows[1].requested, -0.5)
  assert.equal(frame.yaw, 1)
  assert.ok(finLoads(config, frame)[0].normal)
  assert.equal(finLoads(config, { ...frame, time: 0.11 })[0].normal, 0)
  assert.equal(axisReadings(both, frame)[1].applied, 1)
})

test('only attached, selected freeform hinges count, even at zero speed or during stall', () => {
  const stalled = {
    ...neutral,
    finFlow: { [finKey(tail.id, 1)]: { stalled: true, detached: false, efficiency: 0.1 } },
  }
  const lone = { ...tail, count: 1, rotation: Math.PI / 4 }
  const cfg = { ...both, rocket: { ...config.rocket, fins: [lone, { ...trim, freeform: false }] } }
  assert.deepEqual(
    axisReadings(cfg, stalled).map((row) => row.applied),
    [0, 0, 0],
  )
  const lost = { ...neutral, finFlow: { [finKey(tail.id, 1)]: detached } }
  assert.ok(axisReadings(cfg, lost).every((row) => row.applied === undefined))
})

test('an unselected set cannot fill a missing axis on an intact sparse set', () => {
  const pair = { ...tail, count: 2, rotation: Math.PI / 2 }
  const cfg = { ...config, rocket: { ...config.rocket, fins: [pair, trim] } }
  const rows = axisReadings(cfg, neutral, { ...neutral, yaw: 1 })
  assert.deepEqual(
    rows.map((row) => row.applied),
    [0, undefined, 0],
  )
  assert.equal(rows[1].requested, 1)
})

test('a roll-only row cannot fill a detached steering pair, and its angles and peak loads stay isolated', () => {
  const split = { ...config, ...splitControls(tail, trim) }
  const sample = { ...initialFrame(split), time: 0.2, roll: 1, finPressure: 150 }
  const loads = finLoads(split, sample)
  const rollForce = Math.abs(loads[tail.count].normal)
  assert.ok(rollForce > 0)
  sample.maxFinLoad = maxFinLoad(airframe(split), sample)
  assert.equal(sample.maxFinLoad, rollForce)
  const peaks = finPeaks(split, [sample])
  for (const [i, load] of loads.entries()) {
    const rolling = load.id === trim.id
    assert.equal(load.angle, rolling ? split.finLimit : 0)
    assert.equal(Math.abs(load.normal), rolling ? rollForce : 0)
    assert.deepEqual(peaks[i], rolling ? { peak: rollForce, time: sample.time } : { peak: 0, time: 0 })
  }
  const broken = {
    ...sample,
    yaw: 0.5,
    finFlow: { [finKey(tail.id, 1)]: detached, [finKey(tail.id, 3)]: detached },
  }
  const rows = axisReadings(split, broken)
  assert.deepEqual(
    rows.map((r) => r.applied),
    [0, undefined, 1],
  )
  assert.equal(rows[1].requested, 0.5)
})

test('lag on a reversed pair affects only the assigned axis and disabled hinges leave no other readings', () => {
  const cfg: Config = { ...config, finRouting: { [tail.id]: { pairs: ['-yaw', 'off'] } } }
  const sample = {
    ...initialFrame(cfg),
    pitch: 1,
    yaw: 1,
    roll: 1,
    deflections: { [finKey(tail.id, 1)]: -0.25, [finKey(tail.id, 3)]: 0.5 },
  }
  assert.deepEqual(
    axisReadings(cfg, sample).map((r) => r.applied),
    [undefined, 0.375, undefined],
  )
})
