import assert from 'node:assert/strict'
import { test } from 'node:test'
import { motors, rockets } from '../data/examples.ts'
import { defaults, preset } from '../flight/models.ts'
import type { Config, FinFlowMap, Fins } from '../types.ts'
import { remainingBody } from './airflow.ts'
import { finKey } from './fins.ts'
import { massProperties, massProperties3D } from './inertia.ts'

const tube = { id: 'tube', name: 'Tube', type: 'bodytube', mass: 1, length: 2, offset: 0 }
const set = { ...tube, id: 'fins', type: 'freeformfinset', offset: 1, length: 1 }
const points: Fins['points'] = [
  [0, 0],
  [1, 0],
  [1, 0.2],
  [0, 0.2],
]
const radial = 0.3 ** 2 + 0.2 ** 2 / 12

// The catalog gives relative weights. The tube weighs 4 kg, each blade 1 kg.
function model(rotation = 0): Config {
  const config = defaults()
  const fin = { ...set, count: 4, freeform: true, rotation, points }
  return {
    ...config,
    rocket: { ...config.rocket, dryMass: 8, length: 2, diameter: 0.4, parts: [tube, set], fins: [fin] },
    motor: { ...config.motor, mass: 2, diameter: 0.2, length: 1, propellant: 1 },
  }
}

function lost(...indices: number[]): FinFlowMap {
  return Object.fromEntries(
    indices.map((index) => [
      finKey(set.id, index),
      {
        detached: true,
        detachedAt: 0.01,
        stalled: false,
        efficiency: 0,
      },
    ]),
  )
}

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-11, `expected ${expected}, got ${actual}`)
}

test('all loss patterns of the bundled models have positive definite inertia throughout burn', () => {
  for (const rocket of rockets) {
    const cfg = { ...defaults(), ...preset(rocket, motors) }
    const keys = rocket.fins.flatMap((fin) =>
      Array.from({ length: fin.count }, (_, i) => finKey(fin.id, i + 1)),
    )
    for (let mask = 0; mask < 2 ** keys.length; mask++) {
      const flow = Object.fromEntries(
        keys
          .filter((_, i) => mask & (1 << i))
          .map((key) => [key, { detached: true, stalled: false, efficiency: 0, detachedAt: 0.01 }]),
      )
      const body = remainingBody(rocket, flow)
      for (const burned of [0, 0.5, 1]) {
        const mass = body.dryMass + cfg.motor.mass - burned * cfg.motor.propellant
        const { inertia, products } = massProperties3D(cfg, mass, flow)
        const { pitch: x, yaw: y, roll: z } = inertia
        const { pitchYaw: a, pitchRoll: b, yawRoll: c } = products
        assert.ok(x > 0 && x * y > a ** 2)
        assert.ok(x * y * z + 2 * a * b * c > x * c ** 2 + y * b ** 2 + z * a ** 2)
      }
    }
  }
})

test('intact and fully detached symmetric sets preserve the on-axis model', () => {
  const cfg = model(0.53)
  const intact = massProperties3D(cfg, 10)
  const bare = { ...cfg, rocket: { ...cfg.rocket, dryMass: 4, parts: [tube], fins: [] } }
  const stripped = massProperties3D(cfg, 6, lost(1, 2, 3, 4))
  for (const [state, expected] of [
    [intact, massProperties(cfg, 10)],
    [stripped, massProperties(bare, 6)],
  ] as const) {
    assert.equal(state.center, expected.center)
    assert.deepEqual(state.inertia, expected.inertia)
    assert.deepEqual(state.offset, { right: 0, down: 0 })
    assert.deepEqual(state.products, { pitchYaw: 0, pitchRoll: 0, yawRoll: 0 })
  }
  assert.deepEqual(massProperties3D(cfg, 10), intact)
})

test('lost bottom blade shifts the CG up, with changing motor mass and parallel-axis terms', () => {
  const cfg = model()
  const damage = lost(1)
  for (const motor of [2, 1]) {
    const mass = 7 + motor
    const state = massProperties3D(cfg, mass, damage)
    const center = (4 + (3 + motor) * 1.5) / mass
    const tubeAndMotor =
      4 * (4 / 12 + 0.2 ** 2 / 2 + (center - 1) ** 2) +
      motor * (1 / 12 + 0.1 ** 2 / 4 + (1.5 - center) ** 2)
    const transverse = tubeAndMotor + 3 * (1 / 12 + (1.5 - center) ** 2)
    near(state.center, center)
    near(state.offset.right, 0)
    near(state.offset.down, -0.3 / mass)
    near(state.inertia.pitch, transverse + radial - 0.3 ** 2 / mass)
    near(state.inertia.yaw, transverse + 2 * radial)
    near(state.inertia.roll, 4 * 0.2 ** 2 + (motor * 0.1 ** 2) / 2 + 3 * radial - 0.3 ** 2 / mass)
    near(state.products.yawRoll, -0.3 * (1.5 - center))
    near(state.products.pitchRoll, 0)
    near(state.products.pitchYaw, 0)
  }
})

test('opposite losses cancel the offset but leave two different transverse inertias', () => {
  const state = massProperties3D(model(), 8, lost(1, 3))
  assert.deepEqual(state.offset, { right: 0, down: 0 })
  assert.deepEqual(state.products, { pitchYaw: 0, pitchRoll: 0, yawRoll: 0 })
  near(state.inertia.yaw - state.inertia.pitch, 2 * radial)
})

test('mirroring an oblique loss reverses only products involving the right axis', () => {
  const loss = lost(1)
  for (const sign of [-1, 1]) {
    const state = massProperties3D(model((sign * Math.PI) / 4), 9, loss)
    const arm = 0.3 / Math.SQRT2
    near(state.offset.right, (sign * arm) / 9)
    near(state.offset.down, -arm / 9)
    near(state.products.pitchYaw, sign * (radial / 2 + arm ** 2 / 9))
    near(state.products.pitchRoll, -sign * arm * (1.5 - state.center))
    near(state.products.yawRoll, -arm * (1.5 - state.center))
  }
})

test('single swept triangular blade retains its intrinsic covariance in either winding', () => {
  const triangle: Fins['points'] = [
    [0, 0],
    [1, 0],
    [1, 0.3],
  ]
  for (const outline of [triangle, [...triangle].reverse()]) {
    const cfg = model()
    const fin = { ...cfg.rocket.fins[0], count: 1, points: outline }
    cfg.rocket = { ...cfg.rocket, dryMass: 1, parts: [set], fins: [fin] }
    const state = massProperties3D(cfg, 1)
    near(state.center, 1 + 2 / 3)
    near(state.offset.down, 0.3)
    near(state.inertia.pitch, (1 + 0.3 ** 2) / 18)
    near(state.inertia.yaw, 1 / 18)
    near(state.inertia.roll, 0.3 ** 2 / 18)
    near(state.products.yawRoll, 0.3 / 36)
  }
})
