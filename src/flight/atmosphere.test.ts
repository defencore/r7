import assert from 'node:assert/strict'
import { test } from 'node:test'
import { staticPressurePa } from './atmosphere.ts'

test('static pressure follows the geometric altitude table in pascals', () => {
  // U.S. Standard Atmosphere, 1976, Table I, geometric metric rows.
  // Allow one unit of the last printed digit after conversion from millibars.
  for (const [height, expected, tolerance] of [
    [-1000, 113930, 10],
    [0, 101325, 0],
    [1000, 89876, 1],
    [5000, 54048, 1],
    [10000, 26499, 1],
    [11000, 22699, 1],
    [15000, 12111, 1],
    [20000, 5529.3, 0.1],
  ]) {
    const pa = staticPressurePa(height)
    assert.ok(pa !== undefined && Math.abs(pa - expected) <= tolerance, `${height} m gave ${pa} Pa`)
  }
})

test('static pressure falls continuously through the 11 km geopotential boundary', () => {
  const boundary = (6356766 * 11000) / (6356766 - 11000)
  const below = staticPressurePa(boundary - 0.001)!
  const at = staticPressurePa(boundary)!
  const above = staticPressurePa(boundary + 0.001)!
  assert.ok(Math.abs(at - 22632) < 1)
  assert.ok(below > at && at > above)
  assert.ok(below - above < 0.01)
})

test('static pressure is unavailable beyond the supported heights or for invalid input', () => {
  for (const height of [-1000.01, 20000.01, NaN, -Infinity, Infinity]) {
    assert.equal(staticPressurePa(height), undefined)
  }
})
