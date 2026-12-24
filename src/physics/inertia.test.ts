import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import type { Config, Fins, Part } from '../types.ts'
import { finCenter, massProperties } from './inertia.ts'

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-11, `expected ${expected}, got ${actual}`)
}

const tube: Part = { id: 'tube', name: 'Tube', type: 'bodytube', mass: 6, length: 2, offset: 0 }
function design(parts: Part[], fins: Fins[] = []): Config {
  const config = defaults()
  return {
    ...config,
    rocket: { ...config.rocket, dryMass: 6, length: 2, diameter: 0.4, parts, fins },
    motor: { ...config.motor, mass: 2, diameter: 0.2, length: 1, propellant: 1 },
  }
}

test('a uniform thin tube and a conical shell have distinct axial centers and inertias', () => {
  const body = massProperties(design([tube]), 6)
  near(body.center, 1)
  near(body.inertia.roll, 6 * 0.2 ** 2)
  near(body.inertia.pitch, 6 * (2 ** 2 / 12 + 0.2 ** 2 / 2))
  near(body.inertia.yaw, body.inertia.pitch)
  const cone = massProperties(design([{ ...tube, type: 'nosecone' }]), 6)
  near(cone.center, 4 / 3)
  near(cone.inertia.roll, (6 * 0.2 ** 2) / 2)
  near(cone.inertia.pitch, 6 * (2 ** 2 / 18 + 0.2 ** 2 / 4))
})

test('parallel-axis shifts reflect mass distribution while preserving the stated dry mass', () => {
  const ring = { ...tube, length: 0, mass: 1 }
  const separated = massProperties(design([ring, { ...ring, offset: 2 }]), 6)
  const together = massProperties(design([{ ...ring, offset: 1 }]), 6)
  near(separated.center, together.center)
  near(separated.inertia.roll, 6 * 0.2 ** 2)
  near(separated.inertia.roll, together.inertia.roll)
  near(separated.inertia.pitch - together.inertia.pitch, 6)
})

test('aft motor geometry and remaining mass change the center and both principal moments', () => {
  const config = design([tube])
  const dry = massProperties(config, 6)
  const full = massProperties(config, 8)
  const spent = massProperties(config, 7)
  for (const [body, mass] of [
    [full, 2],
    [spent, 1],
  ] as const) {
    const center = (6 + mass * 1.5) / (6 + mass)
    near(body.center, center)
    near(body.inertia.roll, dry.inertia.roll + (mass * 0.1 ** 2) / 2)
    near(
      body.inertia.yaw,
      dry.inertia.yaw + 6 * (center - 1) ** 2 + mass * ((1.5 - center) ** 2 + 1 / 12 + 0.1 ** 2 / 4),
    )
  }
  assert.ok(full.center > spent.center)
  assert.ok(full.inertia.pitch > spent.inertia.pitch)
  assert.deepEqual(massProperties(config, 8), full)
})

test('fin inertia includes the whole planform once, independent of winding and fin count', () => {
  const part = { ...tube, id: 'fins', type: 'freeformfinset', offset: 0.8, length: 1 }
  const points: Fins['points'] = [
    [0, 0],
    [1, 0],
    [1, 0.2],
    [0, 0.2],
  ]
  for (const count of [3, 4]) {
    const fin = {
      ...part,
      count,
      rotation: 0.7,
      freeform: true,
      points: count === 3 ? points : [...points].reverse(),
    }
    const config = design([part], [fin])
    const center = finCenter(config.rocket, fin)
    near(center.offset, 1.3)
    near(center.radius, 0.3)
    const body = massProperties(config, 6)
    near(body.center, center.offset)
    const radial = 0.3 ** 2 + 0.2 ** 2 / 12
    near(body.inertia.roll, 6 * radial)
    near(body.inertia.pitch, 6 * (1 / 12 + radial / 2))
  }
})

test('swept fin uses its triangular area center and a collapsed outline uses the root chord', () => {
  const config = design([tube])
  const fin: Fins = {
    ...tube,
    count: 4,
    rotation: 0,
    freeform: true,
    points: [
      [0, 0],
      [1, 0.3],
      [1, 0],
    ],
  }
  const center = finCenter(config.rocket, fin)
  near(center.offset, 2 / 3)
  near(center.radius, 0.3)
  const collapsed = finCenter(config.rocket, {
    ...fin,
    points: [
      [0, 0],
      [0.5, 0],
      [1, 0],
    ],
  })
  near(collapsed.offset, 0.5)
  near(collapsed.radius, 0.2)
})
