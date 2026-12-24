import assert from 'node:assert/strict'
import { test } from 'node:test'
import { directDistance, offsets, polarPosition, radiusAtDistance } from './targetPlacement.ts'

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `Expected ${expected}, got ${actual}`)
}

test('balloon azimuth increases clockwise from north and wraps at 360°', () => {
  for (const [azimuth, east, north] of [
    [0, 0, 100],
    [90, 100, 0],
    [180, 0, -100],
    [270, -100, 0],
    [360, 0, 100],
  ]) {
    const point = offsets(100, azimuth)
    near(point.east, east)
    near(point.north, north)
    const polar = polarPosition({ east, north })
    near(polar.radius, 100)
    near(polar.azimuth, azimuth % 360)
  }
})

test('switching placement modes preserves fractional distances and bearings in all quadrants', () => {
  for (const azimuth of [0.01, 36.87, 108.425, 238.9, 314.25, 359.99]) {
    const radius = 1423.456
    const original = offsets(radius, azimuth)
    let point = original
    for (let i = 0; i < 10; i++) {
      const polar = polarPosition(point)
      near(polar.radius, radius)
      near(polar.azimuth, azimuth)
      point = offsets(polar.radius, polar.azimuth)
    }
    near(point.east, original.east)
    near(point.north, original.north)
  }
})

test('a balloon directly above launch retains the selected azimuth at zero radius', () => {
  const origin = { east: 0, north: 0 }
  assert.deepEqual(polarPosition(origin), { radius: 0, azimuth: 0 })
  assert.deepEqual(polarPosition(origin, 234.5), { radius: 0, azimuth: 234.5 })
  assert.equal(polarPosition({ east: 0, north: 25 }, 234.5).azimuth, 0)
})

test('direct distance uses the height difference above or below an air launch', () => {
  const target = { east: -30, north: 40, altitude: 200 }
  near(directDistance(target, 200), 50)
  near(directDistance(target, 80), 130)
  near(directDistance(target, 320), 130)
  near(directDistance({ east: 0, north: 0, altitude: 130 }, 200), 70)
})

test('setting direct distance preserves altitude and cannot place a balloon closer than vertical', () => {
  near(radiusAtDistance(500, 300), 400)
  near(radiusAtDistance(500, -300), 400)
  near(radiusAtDistance(500, 0), 500)
  near(radiusAtDistance(75, 75), 0)
  near(radiusAtDistance(70, 75), 0)
})

test('radius respects the existing coordinate bounds without changing direction', () => {
  const { east, north } = offsets(20000, 315)
  near(east, -10000)
  near(north, 10000)
  near(offsets(20000, 180).north, -10000)
})
