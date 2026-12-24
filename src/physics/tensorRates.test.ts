import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FinAxes } from '../types.ts'
import { integrateRates } from './rotation.ts'
import { integrateTensorRates } from './tensorRates.ts'

const dt = 0.01
const zero = { pitch: 0, yaw: 0, roll: 0 }
const free = { transverse: 0, roll: 0 }
const body = {
  center: 0.5,
  offset: { right: 0.003, down: -0.004 },
  inertia: { pitch: 2, yaw: 2.25, roll: 0.7 },
  products: { pitchYaw: -0.12, pitchRoll: 0.08, yawRoll: 0.11 },
}

function near(actual: number, expected: number, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) < tolerance, `expected ${expected}, got ${actual}`)
}

function invariants({ pitch: p, yaw: y, roll: r }: FinAxes) {
  const x = 2 * p - 0.12 * y + 0.08 * r
  const z = 0.08 * p + 0.11 * y + 0.7 * r
  const side = -0.12 * p + 2.25 * y + 0.11 * r
  return { energy: (p * x + y * side + r * z) / 2, momentum: Math.hypot(x, side, z) }
}

test('tensor integration reduces to the axial solver with equal transverse moments', () => {
  const symmetric = {
    ...body,
    offset: { right: 0, down: 0 },
    inertia: { pitch: 2, yaw: 2, roll: 0.5 },
    products: { pitchYaw: 0, pitchRoll: 0, yawRoll: 0 },
  }
  const start = { pitch: 1, yaw: 0.7, roll: 4 }
  const damping = { transverse: 20, yaw: 50, cross: -3, roll: 4 }
  for (const scale of [1, 10000]) {
    const applied = { pitch: -0.4 * scale, yaw: 0.6 * scale, roll: -scale }
    const expected = integrateRates(symmetric, start, applied, damping, dt)
    const actual = integrateTensorRates(symmetric, start, applied, damping, dt)
    for (const key of ['rate', 'acceleration', 'torque'] as const) {
      for (const axis of ['pitch', 'yaw', 'roll'] as const) near(actual[key][axis], expected[key][axis])
    }
  }
})

test('signed tensor entries and left-handed gyro terms reproduce a pure pitch acceleration', () => {
  // A unit pitch acceleration has midpoint rate (0.005, 0, 0).
  // I times the acceleration is (2, -0.12, 0.08). The gyroscopic
  // contribution to applied torque is (0, 0.000002, 0.000003).
  const moment = { pitch: 2, yaw: -0.119998, roll: 0.080003 }
  const result = integrateTensorRates(body, zero, moment, free, dt)
  near(result.acceleration.pitch, 1)
  near(result.acceleration.yaw, 0)
  near(result.acceleration.roll, 0)
  const coupled = integrateTensorRates(body, zero, { ...zero, pitch: 2 }, free, dt)
  assert.ok(coupled.rate.yaw > 0 && coupled.rate.roll < 0)
  near(coupled.torque.yaw, 0)
  near(coupled.torque.roll, 0)
})

test('free triaxial rotation conserves energy and angular momentum magnitude', () => {
  let rate = { pitch: 0.4, yaw: -0.25, roll: 3 }
  const start = invariants(rate)
  for (let i = 0; i < 3000; i++) {
    const step = integrateTensorRates(body, rate, zero, free, dt)
    rate = step.rate
    const state = invariants(rate)
    near(state.energy, start.energy)
    near(state.momentum, start.momentum)
    for (const torque of Object.values(step.torque)) near(torque, 0)
  }
})

test('coupled damping dissipates rotation and the reported moment includes it', () => {
  let rate = { pitch: 1.1, yaw: -0.2, roll: 5 }
  const damping = { transverse: 15, yaw: 20, cross: 8, roll: 3 }
  for (let i = 0; i < 100; i++) {
    const step = integrateTensorRates(body, rate, zero, damping, dt)
    const { pitch, yaw, roll } = step.rate
    assert.ok(invariants(step.rate).energy < invariants(rate).energy)
    near(step.torque.pitch, -15 * pitch - 8 * yaw)
    near(step.torque.yaw, -8 * pitch - 20 * yaw)
    near(step.torque.roll, -3 * roll)
    rate = step.rate
  }
})
