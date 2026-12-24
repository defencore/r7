import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { decodePlaces, nearestPlace, type Place } from './places.ts'
import { defaultSite } from './site.ts'

test('offline index resolves new coordinates and has no label far from settlements', () => {
  const places = decodePlaces(readFileSync(new URL('../../public/places.gz', import.meta.url)))
  assert.ok(places.every(([lat], i) => i === 0 || lat >= places[i - 1][0]))
  assert.equal(nearestPlace(places, 42.3948, -83.2955)?.name, 'Redford')
  const start = nearestPlace(places, defaultSite.siteLatitude, defaultSite.siteLongitude)
  assert.equal(start?.country, 'PE')
  assert.ok(start.km < 0.1)
  assert.equal(nearestPlace(places, 50.4501, 30.5234)?.name, 'Kyiv')
  assert.equal(nearestPlace(places, 48.8566, 2.3522)?.name, 'Paris')
  assert.equal(nearestPlace(places, 0, 0), undefined)
})

test('nearest place crosses the date line and respects the 25 km limit', () => {
  const places: Place[] = [
    [-0.1, 179.9, 'South', 'AA'],
    [0, -179.99, 'East', 'BB'],
    [0, 179.87, 'West', 'CC'],
  ]
  assert.equal(nearestPlace(places, 0, 179.98)?.name, 'East')
  assert.equal(nearestPlace(places, 0.22, 179.87)?.name, 'West')
  assert.equal(nearestPlace(places, 0.23, 179.87), undefined)
  assert.equal(nearestPlace(places, 0, 179.6), undefined)
})
