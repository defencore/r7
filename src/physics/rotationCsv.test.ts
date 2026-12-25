import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { airframe } from './airframe.ts'
import { flightCsv } from './csv.ts'
import { initialFrame } from './index.ts'

test('CSV distinguishes the intact reference Cd from the changing drag factor', async () => {
  const base = defaults()
  for (const cd of [undefined, 0, 0.41726]) {
    const config = { ...base, rocket: { ...base.rocket, cd } }
    const first = initialFrame(config)
    const second = { ...first, time: 0.01, air: { ...first.air!, dragFactor: 1.4 } }
    const [head, ...rows] = (await flightCsv(config, [first, second]).text()).trim().split('\r\n')
    const columns = head.replaceAll('"', '').split(',')
    const expected = cd ?? airframe(config).dragArea / (Math.PI * (config.rocket.diameter / 2) ** 2)
    for (const [i, data] of rows.entries()) {
      const row = data.split(',')
      assert.equal(row.length, columns.length)
      assert.equal(row[columns.indexOf('drag_factor')], i === 0 ? '1' : '1.4')
      assert.equal(row[columns.indexOf('reference_cd')], String(+expected.toPrecision(10)))
      assert.equal(
        row[columns.indexOf('reference_cd_source')],
        cd === undefined ? '"geometry_estimate"' : '"model_override"',
      )
    }
  }
})

test('CSV separates simulated body axes in SI from angular motion measured between poses', async () => {
  const config = defaults()
  const frame = {
    ...initialFrame(config),
    rotation: {
      center: 0.32,
      inertia: { pitch: 0.004, yaw: 0.004, roll: 1.25e-8 },
      torque: { pitch: -0.015, yaw: 0.007, roll: 0 },
      rate: { pitch: 1, yaw: -2, roll: 3 },
      acceleration: { pitch: 4, yaw: -5, roll: 6 },
    },
  }
  const [head, data] = (await flightCsv(config, [frame]).text()).split('\r\n')
  const columns = head.replaceAll('"', '').split(',')
  const row = data.split(',')
  assert.equal(row.length, columns.length)
  const expected = {
    cg_from_nose_m: 0.32,
    inertia_pitch_kg_m2: 0.004,
    inertia_yaw_kg_m2: 0.004,
    inertia_roll_kg_m2: 1.25e-8,
    torque_pitch_N_m: -0.015,
    torque_yaw_N_m: 0.007,
    torque_roll_N_m: 0,
    body_pitch_rate_rad_s: 1,
    body_yaw_rate_rad_s: -2,
    body_roll_rate_rad_s: 3,
    body_pitch_accel_rad_s2: 4,
    body_yaw_accel_rad_s2: -5,
    body_roll_accel_rad_s2: 6,
  }
  const legacy = await flightCsv(config, [initialFrame(config, 5)], 5).text()
  const [legacyHead, legacyData] = legacy.split('\r\n')
  assert.equal(legacyHead, head)
  const legacyRow = legacyData.split(',')
  assert.equal(legacyRow.length, row.length)
  for (const [name, value] of Object.entries(expected)) {
    const column = columns.indexOf(name)
    assert.equal(row[column], String(value), name)
    assert.equal(legacyRow[column], '', name)
  }
  assert.equal(row[columns.indexOf('roll_rate_deg_s')], '')
})

test('CSV reports the sampled atmosphere and signed tensor entries only for v10 flights', async () => {
  const config = defaults()
  const frame = initialFrame(config)
  const sample = {
    ...frame,
    rotation: {
      ...frame.rotation!,
      offset: { right: -0.00035, down: 2.3e-8 },
      products: { pitchYaw: 1.25e-10, pitchRoll: -6.2e-8, yawRoll: 0 },
    },
    air: {
      pressure: 89000,
      temperature: 281,
      density: 1.1,
      soundSpeed: 336,
      mach: 1.02,
      dynamicPressure: 64400,
      dragFactor: 1.35,
    },
  }
  const [head, data] = (await flightCsv(config, [sample]).text()).split('\r\n')
  const [oldHead, oldData] = (await flightCsv(config, [initialFrame(config, 9)], 9).text()).split('\r\n')
  assert.equal(oldHead, head)
  const columns = head.replaceAll('"', '').split(',')
  const row = data.split(',')
  const legacy = oldData.split(',')
  assert.equal(columns.length, row.length)
  assert.equal(columns.length, legacy.length)
  assert.equal(columns.filter((c) => c === 'static_pressure_Pa').length, 1)
  assert.equal(row[columns.indexOf('static_pressure_Pa')], '89000')
  assert.ok(Number(legacy[columns.indexOf('static_pressure_Pa')]) > 0)
  const expected = {
    cg_right_m: -0.00035,
    cg_down_m: 2.3e-8,
    inertia_pitch_yaw_kg_m2: 1.25e-10,
    inertia_pitch_roll_kg_m2: -6.2e-8,
    inertia_yaw_roll_kg_m2: 0,
    air_temperature_K: 281,
    air_density_kg_m3: 1.1,
    sound_speed_m_s: 336,
    mach: 1.02,
    dynamic_pressure_Pa: 64400,
    drag_factor: 1.35,
  }
  for (const [name, value] of Object.entries(expected)) {
    const index = columns.indexOf(name)
    assert.equal(row[index], String(value), name)
    assert.equal(legacy[index], '', name)
  }
})
