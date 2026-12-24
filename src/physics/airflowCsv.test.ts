import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { flightCsv } from './csv.ts'
import { finKey } from './fins.ts'
import { initialFrame } from './index.ts'

test('CSV preserves per-fin flow, detached blades and canopy load independently of deployment flags', async () => {
  const config = { ...defaults(), control: 'manual' as const }
  const start = initialFrame(config)
  const tail = config.rocket.fins[0]
  const sample = {
    ...start,
    time: 0.01,
    pitch: 1,
    finPressure: 100,
    mainTorn: true,
    drogueTorn: false,
    canopyLoad: 98.125,
    finFlow: {
      [finKey(tail.id, 1)]: { stalled: true, detached: false, efficiency: 0.375 },
      [finKey(tail.id, 2)]: { stalled: false, detached: true, efficiency: 1, detachedAt: 0.01 },
    },
  }
  const after = { ...sample, time: 0.02, canopyLoad: 0 }
  const csv = await flightCsv(config, [start, sample, after]).text()
  const [header, first, second, third] = csv
    .trim()
    .replaceAll('"', '')
    .split('\r\n')
    .map((row) => row.split(','))
  assert.equal(first.length, header.length)
  assert.equal(second.length, header.length)
  const legacy = await flightCsv(config, [initialFrame(config, 6)], 6).text()
  const [legacyHeader, legacyValues] = legacy
    .trim()
    .replaceAll('"', '')
    .split('\r\n')
    .map((row) => row.split(','))
  assert.deepEqual(legacyHeader, header)
  assert.equal(legacyValues.length, header.length)
  for (const [name, initial, current] of [
    ['canopy_load_N', '0', '98.125'],
    ['drogue_torn', '0', '0'],
    ['main_torn', '0', '1'],
    ['Tail fins 1 stalled', '0', '1'],
    ['Tail fins 1 detached', '0', '0'],
    ['Tail fins 1 efficiency', '1', '0.375'],
    ['Tail fins 2 stalled', '0', '0'],
    ['Tail fins 2 detached', '0', '1'],
    ['Tail fins 2 efficiency', '1', '0'],
    ['Tail fins 3 efficiency', '1', '1'],
  ]) {
    const index = header.indexOf(name)
    assert.equal(first[index], initial, name)
    assert.equal(second[index], current, name)
    assert.equal(legacyValues[index], '', name)
  }
  assert.equal(second[header.indexOf('main')], '0')
  const normal = header.indexOf('Tail fins 2 normal [N]')
  assert.ok(Number(second[normal]) > 0)
  assert.equal(third[normal], '0')
  assert.equal(third[header.indexOf('Tail fins 2 detached')], '1')
  assert.equal(third[header.indexOf('main_torn')], '1')
  assert.equal(third[header.indexOf('canopy_load_N')], '0')
})
