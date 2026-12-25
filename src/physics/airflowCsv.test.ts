import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Config, Fins } from '../types.ts'
import { defaults } from '../flight/models.ts'
import { flightCsv } from './csv.ts'
import { finKey } from './fins.ts'
import { CURRENT_PHYSICS, initialFrame } from './index.ts'
import { motorProfile } from './motor.ts'

function rows(csv: string) {
  return csv
    .trim()
    .replaceAll('"', '')
    .split('\r\n')
    .map((line) => line.split(','))
}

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
      [finKey(tail.id, 2)]: {
        stalled: false,
        detached: true,
        efficiency: 1,
        detachedAt: 0.01,
        overload: { moment: -1.23456, limit: 1, excessSeconds: 0.02 },
      },
    },
  }
  const after = { ...sample, time: 0.02, canopyLoad: 0 }
  const csv = await flightCsv(config, [start, sample, after]).text()
  const [header, first, second, third] = rows(csv)
  assert.equal(first.length, header.length)
  assert.equal(second.length, header.length)
  const legacy = await flightCsv(config, [initialFrame(config, 6)], 6).text()
  const [legacyHeader, legacyValues] = rows(legacy)
  assert.deepEqual(legacyHeader, header)
  assert.equal(legacyValues.length, header.length)
  assert.equal(first[header.indexOf('physics_version')], String(CURRENT_PHYSICS))
  assert.equal(legacyValues[header.indexOf('physics_version')], '6')
  for (const [name, initial, current] of [
    ['simulate_fin_loss', '1', '1'],
    ['trailing_edge_enabled', '0', '0'],
    ['contact_time_s', '', ''],
    ['canopy_load_N', '0', '98.125'],
    ['drogue_torn', '0', '0'],
    ['main_torn', '0', '1'],
    ['Tail fins 1 stalled', '0', '1'],
    ['Tail fins 1 detached', '0', '0'],
    ['Tail fins 1 efficiency', '1', '0.375'],
    ['Tail fins 2 stalled', '0', '0'],
    ['Tail fins 2 detached', '0', '1'],
    ['Tail fins 2 efficiency', '1', '0'],
    ['Tail fins 2 root moment [N·m]', '', '-1.23456'],
    ['Tail fins 2 root limit [N·m]', '', '1'],
    ['Tail fins 3 efficiency', '1', '1'],
  ]) {
    const index = header.indexOf(name)
    assert.equal(first[index], initial, name)
    assert.equal(second[index], current, name)
    assert.equal(legacyValues[index], '', name)
  }
  assert.equal(second[header.indexOf('main')], '0')
  const normal = header.indexOf('Tail fins 2 normal [N]')
  assert.ok(Number(second[normal]) < 0)
  assert.equal(third[normal], '0')
  assert.equal(third[header.indexOf('Tail fins 2 detached')], '1')
  assert.equal(third[header.indexOf('Tail fins 2 root moment [N·m]')], '')
  assert.equal(third[header.indexOf('Tail fins 2 root limit [N·m]')], '')
  assert.equal(third[header.indexOf('main_torn')], '1')
  assert.equal(third[header.indexOf('canopy_load_N')], '0')
})

test('CSV separates passive overload from steering force and contact from recorder time', async () => {
  const config = defaults()
  const [fixed, rear] = config.rocket.fins
  const rectangle = (chord: number): Fins['points'] => [
    [0, 0],
    [0, 0.04],
    [chord, 0.04],
    [chord, 0],
  ]
  const fins = [
    { ...fixed, offset: 0.5, points: rectangle(0.1) },
    { ...rear, offset: 0.6, points: rectangle(0.03) },
  ]
  const setup: Config = {
    ...config,
    rocket: { ...config.rocket, fins },
    control: 'manual',
    finIds: [rear.id],
    simulateFinLoss: false,
  }
  const sample = {
    ...initialFrame(setup),
    time: 0.01,
    contactTime: 0.006237,
    landed: true,
    finFlow: {
      [finKey(fixed.id, 1)]: {
        stalled: false,
        detached: false,
        efficiency: 1,
        overload: { moment: 1.25, limit: 1, excessSeconds: 0.001 },
      },
    },
  }
  async function fields(c: Config) {
    const csv = await flightCsv(c, [sample]).text()
    const [header, row] = rows(csv)
    assert.equal(row.length, header.length)
    return (name: string) => row[header.indexOf(name)]
  }
  const read = await fields(setup)
  assert.equal(read('time_s'), '0.01')
  assert.equal(read('contact_time_s'), '0.006237')
  assert.equal(
    +read('curve_thrust_N'),
    +motorProfile(setup.motor).thrustAt(sample.contactTime).toFixed(7),
  )
  assert.equal(read('simulate_fin_loss'), '0')
  assert.equal(read('trailing_edge_enabled'), '1')
  assert.equal(read('max_fin_normal_N'), '0')
  assert.equal(read('Tail fins 1 normal [N]'), '0')
  assert.equal(read('Tail fins 1 root moment [N·m]'), '1.25')
  assert.equal(read('Tail fins 1 root limit [N·m]'), '1')
  const disabled = await fields({ ...setup, trailingEdge: false })
  assert.equal(disabled('trailing_edge_enabled'), '0')
})
