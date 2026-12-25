import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import type { Config, Frame } from '../types.ts'
import { flightCsv } from './csv.ts'
import { finKey } from './fins.ts'
import { initialFrame, type PhysicsVersion } from './index.ts'

const base = defaults()
const [tail, trim] = base.rocket.fins
const config: Config = {
  ...base,
  control: 'manual',
  hingePercent: { [tail.id]: 0, [trim.id]: 100 },
  servo: { ...base.servo, model: 'rate', stallTorque: 2.5 },
}
const moments = {
  [finKey(tail.id, 1)]: -3,
  [finKey(tail.id, 3)]: 1.25,
  [finKey(trim.id, 1)]: 4.72e-10,
}

async function read(cfg: Config, frames: Frame[], version?: PhysicsVersion) {
  const text = await flightCsv(cfg, frames, version).text()
  const [header, ...rows] = text
    .trimEnd()
    .replaceAll('"', '')
    .split('\r\n')
    .map((line) => line.split(','))
  assert.equal(rows.length, frames.length)
  assert.equal(new Set(header).size, header.length)
  for (const row of rows) assert.equal(row.length, header.length)
  function cell(name: string, row = 0) {
    const column = header.indexOf(name)
    assert.ok(column >= 0, 'Missing column ' + name)
    return rows[row][column]
  }
  return { header, cell }
}

test('CSV preserves signed hinge moments, uncapped servo demand and matching legacy headers', async () => {
  const sample = { ...initialFrame(config), time: 0.01, hingeMoments: moments }
  const { header, cell } = await read(config, [sample])
  const legacy = await read(config, [initialFrame(config, 15)], 15)
  assert.deepEqual(legacy.header, header)
  assert.equal(cell('servo_stall_torque_N_m'), '2.5')
  assert.equal(legacy.cell('servo_stall_torque_N_m'), '')
  for (const [prefix, position, moment, demand] of [
    ['Tail fins 1', '0', '-3', '120'],
    ['Tail fins 2', '0', '0', '0'],
    ['Tail fins 3', '0', '1.25', '50'],
    ['Trim fins 1', '100', '4.72e-10', '1.888e-8'],
  ]) {
    assert.equal(cell(prefix + ' hinge position [%]'), position)
    assert.equal(cell(prefix + ' hinge moment [N·m]'), moment)
    assert.equal(cell(prefix + ' servo demand [%]'), demand)
    for (const suffix of [' hinge position [%]', ' hinge moment [N·m]', ' servo demand [%]'])
      assert.equal(legacy.cell(prefix + suffix), '')
  }
})

test('CSV distinguishes ideal actuators, inactive rows and the final loaded sample before loss', async () => {
  const cfg: Config = { ...config, finIds: [tail.id], servo: { ...config.servo, model: 'instant' } }
  const sample = { ...initialFrame(cfg), time: 0.01, hingeMoments: moments }
  const loss = { detached: true, detachedAt: sample.time, stalled: false, efficiency: 1 }
  const detached = { ...sample, finFlow: { [finKey(tail.id, 1)]: loss } }
  const { cell } = await read(cfg, [detached, { ...detached, time: 0.02 }])
  assert.equal(cell('servo_stall_torque_N_m'), '')
  assert.equal(cell('Tail fins 1 servo demand [%]'), '')
  assert.equal(cell('Tail fins 1 hinge moment [N·m]'), '-3')
  assert.equal(cell('Tail fins 1 hinge position [%]'), '0')
  for (const suffix of [' hinge position [%]', ' hinge moment [N·m]', ' servo demand [%]']) {
    assert.equal(cell('Trim fins 1' + suffix), '')
    assert.equal(cell('Tail fins 1' + suffix, 1), '')
  }
})

test('CSV exports default settings before the first flight sample', async () => {
  const cfg: Config = { ...base, control: 'manual' }
  const { cell } = await read(cfg, [initialFrame(cfg)])
  assert.equal(cell('Tail fins 1 hinge position [%]'), '47')
  assert.equal(cell('servo_stall_torque_N_m'), '1')
})
