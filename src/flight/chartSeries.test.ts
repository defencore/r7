import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chartSeries } from './chartSeries.ts'
import { chartScale } from './traces.ts'

test('charts keep brief signed peaks and avoid connecting gaps within a pixel', () => {
  const s = chartSeries([undefined, 0, -7, 5, 4, undefined, -7, undefined], 1, true)
  assert.deepEqual(s, { minimum: -7, maximum: 5, peak: 2, segments: [[1, 2, 3, 4], [6]] })
  assert.equal(chartSeries([undefined, -9, 0, 4], 2).peak, 3)
  assert.equal(chartSeries([undefined], 1).peak, undefined)
  assert.equal(chartSeries([0, 0, 0], 20).peak, 0)
})

test('a small atmospheric pressure change stays readable in hPa', () => {
  const { ticks, fraction } = chartScale(1013.24, 1013.25, true)
  assert.ok(fraction(1013.24) >= 0 && fraction(1013.25) <= 1)
  assert.ok(fraction(1013.25) - fraction(1013.24) > 0.1)
  assert.equal(new Set(ticks.map((v) => v.toFixed(2))).size, ticks.length)
})
