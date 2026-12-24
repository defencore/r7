import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rockets } from '../data/examples.ts'
import { defaults } from '../flight/models.ts'
import type { Fins } from '../types.ts'
import { airframe } from './airframe.ts'

function hinge(points: Fins['points']) {
  const config = defaults()
  const fin = { ...config.rocket.fins[0], points }
  return airframe({ ...config, rocket: { ...config.rocket, fins: [fin] } }).hinges[0]
}

test('a rounded imported root keeps its chord while v7 retains its original fallback', () => {
  const outline = rockets[0].fins[0].points
  const rounded = hinge([...outline.slice(0, -1), [0.171, 1e-6]])
  assert.equal(rounded.chord, Math.sqrt(rounded.area))
  assert.equal(rounded.rootChord, 0.171)
})

test('root measurement tolerates offsets, cyclic shifts, reversed winding and changes in scale', () => {
  const outline: Fins['points'] = [
    [0.01, -1e-6],
    [0.06, 0.05],
    [0.19, 0.05],
    [0.13, 2e-6],
  ]
  for (const scale of [0.1, 1, 10]) {
    for (let i = 0; i < outline.length; i++) {
      const points = [...outline.slice(i), ...outline.slice(0, i)]
      const scaled: Fins['points'] = points.map(([x, y]) => [x * scale, y * scale])
      for (const order of [scaled, [...scaled].reverse()]) {
        assert.ok(Math.abs(hinge(order).rootChord - 0.12 * scale) < 1e-12)
      }
    }
  }
})

test('outlines without distinct root endpoints fall back to the square root of one blade area', () => {
  for (const r of [0, 0.005]) {
    const h = hinge([
      [0, r],
      [0.01, 0.04],
      [0.12, 0.04],
      [0.1, 0.001],
      [0, r],
    ])
    assert.ok(h.area > 0)
    assert.equal(h.rootChord, Math.sqrt(h.area))
  }
})

test('standard models retain the original root chord of every blade', () => {
  const expected = [[0.171, 0.054], [0.098], [0.219, 0.121]]
  for (const [i, rocket] of rockets.entries()) {
    const { hinges } = airframe({ ...defaults(), rocket })
    const chords = rocket.fins.flatMap((fin, j) => Array(fin.count).fill(expected[i][j]))
    assert.deepEqual(
      hinges.map((h) => h.chord),
      chords,
    )
    assert.deepEqual(
      hinges.map((h) => h.rootChord),
      chords,
    )
  }
})
