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
    for (const version of [13, 14, 15, 16, 17, 18, 19]) {
      const expected = integrateRates(symmetric, start, applied, damping, dt, version)
      const actual = integrateTensorRates(symmetric, start, applied, damping, dt, version)
      for (const key of ['rate', 'acceleration', 'torque'] as const) {
        for (const axis of ['pitch', 'yaw', 'roll'] as const)
          near(actual[key][axis], expected[key][axis])
      }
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

const slender = {
  center: 0.5,
  offset: { right: 0, down: 0 },
  inertia: { pitch: 0.001, yaw: 1, roll: 1 },
  products: { pitchYaw: 0, pitchRoll: 0, yawRoll: 0 },
}

test('a small transverse principal moment introduces no external torque during free rotation', () => {
  // The same tensor with the principal axis aligned to pitch and rotated
  // in the pitch/yaw plane. The second case has large products of inertia.
  const gap = slender.inertia.yaw - slender.inertia.pitch
  for (const [x, y] of [
    [1, 0],
    [0.6, 0.8],
  ]) {
    const tensor = {
      ...slender,
      inertia: { pitch: 1 - gap * x * x, yaw: 1 - gap * y * y, roll: 1 },
      products: { ...slender.products, pitchYaw: -gap * x * y },
    }
    let rate = { pitch: x, yaw: y, roll: 20 }
    for (let i = 0; i < 8; i++) {
      const state = integrateRates(tensor, rate, zero, free, dt)
      rate = state.rate
      near(Math.hypot(...Object.values(state.torque)), 0)
      near(rate.pitch * x + rate.yaw * y, 1)
      near(Math.hypot(rate.yaw * x - rate.pitch * y, rate.roll), 20)
    }
  }
})

test('v14 recordings reproduce the original tensor iteration', () => {
  const start = { pitch: 1, yaw: 0, roll: 20 }
  const state = integrateRates(slender, start, zero, free, dt, 14)
  near(state.rate.pitch, 1.0000029475127103, 1e-13)
  near(state.rate.yaw, -0.1736278368916519, 1e-13)
  near(state.rate.roll, 19.999246320008194, 1e-13)
})
