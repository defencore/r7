import assert from 'node:assert/strict'
import { test } from 'node:test'
import { initialFrame } from '../physics/index.ts'
import { flightCsv } from '../physics/csv.ts'
import { defaults } from './models.ts'
import { cgOffsetMm, recordedRotation } from './motionReadings.ts'

const pose = (time: number, bank: number) => ({
  time,
  bank,
  direction: { x: 0, y: 1, z: 0 },
  referenceRight: { x: 1, y: 0, z: 0 },
})
function near(actual: number | undefined, expected: number) {
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-8, String(actual))
}

test('rotation has no invented start values and respects signed, unwrapped rolls', () => {
  const frames = [pose(0, 361), pose(0.01, 359), pose(0.02, 358)]
  assert.deepEqual(recordedRotation(frames, 0, 0), {})
  const first = recordedRotation(frames, 1, 0)
  near(first.rotationSpeed, 200)
  near(first.rollRate, -200)
  assert.equal(first.rollAcceleration, undefined)
  const next = recordedRotation(frames, 2, 0)
  near(next.rollRate, -100)
  near(next.rollAcceleration, 10000)
  near(next.rotationSpeed, 100)
  assert.deepEqual(recordedRotation(frames, 1, 0), first)
})

test('touchdown rates use the elapsed part of the last recorder interval', () => {
  const contact = { ...pose(0.02, 1.5), contactTime: 0.015 }
  const frames = [pose(0, 0), pose(0.01, 1), contact]
  const reading = recordedRotation(frames, 2, 0)
  near(reading.rotationSpeed, 100)
  near(reading.rollRate, 100)
  near(reading.rollAcceleration, 0)
  near(
    recordedRotation([...frames.slice(0, 2), { ...contact, bank: 2 }], 2, 0).rollAcceleration,
    200 / 0.015,
  )
})

test('animated pose changes include tilt, even without roll, and ignore stationary poses', () => {
  const tilted = { ...pose(1, 0), direction: { x: 0, y: 0, z: -1 } }
  const frames = [pose(0, 0), tilted, { ...tilted, time: 2 }]
  const turn = recordedRotation(frames, 1, 90)
  near(turn.rotationSpeed, 90)
  near(turn.rollRate, 0)
  near(recordedRotation(frames, 2, 90).rotationSpeed, 0)
  const constant = [pose(0, -179), pose(0.01, -180), pose(0.03, -182)]
  near(recordedRotation(constant, 2, 0).rollAcceleration, 0)
})

test('v9 CSV carries reference pressure in Pa and leaves unobserved values blank', async () => {
  const config = { ...defaults(), siteAltitude: 0 }
  const frame = initialFrame(config, 9)
  const frames = [pose(0, 0), pose(0.01, 1), pose(0.02, 3)].map((p, i) => ({
    ...frame,
    ...p,
    position: { ...frame.position, y: i === 2 ? 21000 : 0 },
  }))
  const csv = await flightCsv(config, frames, 9).text()
  const pressure = csv.split('\r\n')[0].split(',').indexOf('"static_pressure_Pa"')
  assert.ok(pressure >= 0)
  const [head, ...rows] = csv
    .trim()
    .split('\r\n')
    .map((row) => row.split(',').slice(pressure, pressure + 4))
  assert.deepEqual(head, [
    '"static_pressure_Pa"',
    '"rotation_speed_deg_s"',
    '"roll_rate_deg_s"',
    '"roll_accel_deg_s2"',
  ])
  assert.deepEqual(rows, [
    ['101325', '', '', ''],
    ['101325', '100', '100', ''],
    ['', '200', '200', '10000'],
  ])
  const older = await flightCsv(config, frames, 3).text()
  for (const line of older.trim().split('\r\n').slice(1)) assert.equal(line.split(',')[pressure], '')
})

test('the CG trace measures radial distance in millimetres and omits legacy samples', () => {
  const config = defaults()
  const { rotation } = initialFrame(config)
  assert.equal(cgOffsetMm(initialFrame(config, 9)), undefined)
  assert.equal(cgOffsetMm({ rotation: { ...rotation!, offset: { right: -0.003, down: 0.004 } } }), 5)
})
