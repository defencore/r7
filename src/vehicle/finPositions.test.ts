import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rockets } from '../data/examples.ts'
import type { Fins } from '../types.ts'
import { finLimits, originalRocket, positionFins } from './finPositions.ts'

const base = rockets[0]
const [tail, trim] = base.fins
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, a + ' != ' + b)

test('offsets are absolute per ID even when names match and rows exchange order', () => {
  const front = { ...trim, name: tail.name, freeform: false }
  const rocket = { ...base, fins: [tail, front] }
  const snapshot = structuredClone(rocket)
  const first = positionFins(rocket, { [front.id]: 10 })
  const next = positionFins(first.rocket, { [tail.id]: -400, [front.id]: 200 })
  near(first.rocket.fins[1].offset, trim.offset + 0.01)
  near(next.rocket.fins[0].offset, tail.offset - 0.4)
  near(next.rocket.fins[1].offset, trim.offset + 0.2)
  near(next.rocket.parts.find((p) => p.id === front.id)!.offset, trim.offset + 0.2)
  assert.equal(next.rocket.fins[1].points, trim.points)
  assert.equal(next.rocket.parts[0], rocket.parts[0])
  assert.equal(originalRocket(next.rocket), rocket)
  const reset = positionFins(next.rocket, { ...next.finShiftMm, [tail.id]: 0 })
  assert.equal(reset.rocket.fins[0], tail)
  assert.deepEqual(reset.finShiftMm, { [front.id]: 200 })
  assert.equal(positionFins(reset.rocket).rocket, rocket)
  assert.deepEqual(rocket, snapshot)
})

test('travel uses the attached edge and tolerates swept tips and rounding', () => {
  const row: Fins = {
    ...tail,
    offset: 0.7,
    points: [
      [-0.02, 0],
      [0.1, 0.08],
      [0.22, 0.08],
      [0.08, 0.000001],
    ],
  }
  const tube = base.parts.find((p) => p.type === 'bodytube')!
  const parts = [
    { ...tube, offset: 0.55, length: 0.3 },
    { ...tube, id: 'forward', offset: 0.18, length: 0.37 },
  ]
  const rocket = { ...base, fins: [row], parts }
  assert.deepEqual(finLimits(rocket, row), { min: -500, max: 70 })
  const split = { ...rocket, noseLength: 0.5501, length: 0.8499 }
  assert.deepEqual(finLimits(split, row), { min: -129, max: 69 })
  assert.deepEqual(positionFins(split, { [row.id]: 5000 }).finShiftMm, { [row.id]: 69 })
  assert.deepEqual(positionFins(split, { [row.id]: -5000 }).finShiftMm, { [row.id]: -129 })
})

test('invalid shifts, unknown IDs and unattached roots cannot move the model', () => {
  const bad = positionFins(base, { other: 10, [trim.id]: NaN, [tail.id]: Infinity })
  assert.equal(bad.rocket, base)
  assert.equal(bad.finShiftMm, undefined)
  const invalid = { ...base, fins: [{ ...tail, offset: 9 }] }
  assert.equal(positionFins(invalid, { [tail.id]: -2 }).rocket, invalid)
})

test('a row crossing a section boundary or overhanging the tail can move inward and reset', () => {
  const body = base.parts.find((p) => p.type === 'bodytube')!
  const parts = [
    { ...body, length: 0.53 },
    { ...body, id: 'aft', offset: 0.72, length: 0.13 },
  ]
  const rocket = { ...base, parts }
  assert.deepEqual(finLimits(rocket, tail), { min: -485, max: 14 })
  const overhang = { ...tail, offset: 0.688 }
  const imported = { ...rocket, fins: [overhang] }
  assert.deepEqual(finLimits(imported, overhang), { min: -508, max: 0 })
  const layout = positionFins(imported, { [tail.id]: -12 })
  near(layout.rocket.fins[0].offset, 0.676)
  assert.equal(positionFins(layout.rocket).rocket, imported)
  const raised: Fins = {
    ...tail,
    points: [
      [0, 0.001],
      [0.05, 0.03],
      [0.171, 0.001],
    ],
  }
  assert.deepEqual(finLimits({ ...base, fins: [raised] }, raised), { min: -485, max: 14 })
})
