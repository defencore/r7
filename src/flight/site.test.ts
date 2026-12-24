import assert from 'node:assert/strict'
import { test } from 'node:test'
import { flightCsv } from '../physics/csv.ts'
import { defaultView } from '../scene/camera.ts'
import { resume, sessionData } from './cache.ts'
import { staticPressurePa } from './atmosphere.ts'
import { defaults } from './models.ts'
import { Recorder } from './recorder.ts'
import { formatSite, defaultSite, moveOnMap, setCoordinates } from './site.ts'

test('Default launch site and signed coordinates retain the entered precision', () => {
  assert.equal(formatSite(defaults()), '12.043180° S · 77.028240° W')
  const point = setCoordinates(defaultSite, 12.123456789, 123.987654321)
  assert.deepEqual(point, {
    siteEast: 0,
    siteNorth: 0,
    siteLatitude: 12.123456789,
    siteLongitude: 123.987654321,
  })
  assert.equal(formatSite(point), '12.123457° N · 123.987654° E')
})

test('local moves are absolute on the same map and degree entry recenters beyond the edge', () => {
  const nearby = setCoordinates(defaultSite, -12.04218, -77.02724)
  assert.equal(nearby.siteNorth, 111)
  assert.equal(nearby.siteEast, 109)
  const start = moveOnMap(defaultSite, -123, 314)
  const corner = moveOnMap(start, 1024, -1024)
  assert.equal(formatSite(corner), formatSite(moveOnMap(defaultSite, 1024, -1024)))
  assert.equal(formatSite(moveOnMap(corner, 0, 0)), formatSite(defaultSite))
  assert.deepEqual(setCoordinates(start, corner.siteLatitude, corner.siteLongitude), corner)
  const beyond = setCoordinates(corner, corner.siteLatitude, corner.siteLongitude + 0.0001)
  assert.equal(beyond.siteNorth, 0)
  assert.equal(beyond.siteEast, 0)
})

test('longitude uses the short path across the date line and polar sites stay finite', () => {
  const west = setCoordinates(defaultSite, 0, 179.9995)
  const east = setCoordinates(west, 0, -179.9995)
  assert.equal(east.siteEast, 111)
  assert.equal(east.siteNorth, 0)
  assert.equal(east.siteLongitude, -179.9995)
  assert.ok(moveOnMap(west, 111, 0).siteLongitude < -179.999)
  assert.ok(moveOnMap(east, 0, 0).siteLongitude > 179.999)
  for (const sign of [-1, 1]) {
    const pole = setCoordinates(east, sign * 90, sign * 180)
    assert.deepEqual(pole, {
      siteLatitude: sign * 90,
      siteLongitude: sign * 180,
      siteEast: 0,
      siteNorth: 0,
    })
    const moved = moveOnMap(pole, 800, -600)
    assert.ok(Math.abs(moved.siteLatitude) < 90 && Math.abs(moved.siteLongitude) <= 180)
    assert.equal(Math.round((90 - Math.abs(moved.siteLatitude)) * 111195), 1000)
  }
})

test('session reload migrates legacy offsets and preserves explicitly selected sites in the CSV', async () => {
  const config = defaults()
  const previous = moveOnMap(defaultSite, -377, 212)
  const current = setCoordinates(defaultSite, 0, -115.87654321)
  const rec = new Recorder({ ...config, ...previous })
  rec.toggle()
  rec.tick(0.1)
  rec.reset({ ...config, ...current })
  rec.toggle()
  rec.tick(0.1)
  const stored = sessionData(rec, defaultView)
  delete stored.previous[0].config.siteLatitude
  delete stored.previous[0].config.siteLongitude
  const restored = resume(JSON.parse(JSON.stringify(stored)), {
    rockets: [config.rocket],
    motors: [config.motor],
  })!.rec
  assert.deepEqual(restored.saved[0], rec.saved[0])
  assert.deepEqual(restored.run, rec.run)
  const { config: settings, frames } = restored.run
  const [header, ...rows] = (await flightCsv(settings, frames).text()).trim().split('\r\n')
  const columns = header.split(',')
  const lat = columns.indexOf('"site_latitude_deg"')
  const lon = columns.indexOf('"site_longitude_deg"')
  assert.equal(rows.length, frames.length)
  for (const row of rows) {
    const fields = row.split(',')
    assert.equal(fields[lat], '0')
    assert.equal(fields[lon], '-115.87654321')
  }
})

test('the ground toggle and elevation survive reload and distinguish AGL from ASL in CSV', async () => {
  const config = { ...defaults(), ground: false, siteAltitude: 1234, elevation: 0 }
  const rec = new Recorder(config)
  rec.toggle()
  rec.tick(1)
  const restored = resume(sessionData(rec, defaultView), {
    rockets: [config.rocket],
    motors: [config.motor],
  })!.rec
  assert.deepEqual(restored.run, rec.run)
  assert.ok(restored.frame.position.y < 0)
  const csv = await flightCsv(restored.run.config, restored.run.frames).text()
  const rows = csv.trim().split('\r\n')
  const columns = rows[0].split(',')
  const start = columns.indexOf('"site_altitude_m"')
  assert.deepEqual(columns.slice(start, start + 4), [
    '"site_altitude_m"',
    '"altitude_asl_m"',
    '"ground_enabled"',
    '"static_pressure_Pa"',
  ])
  const values = rows.at(-1)!.split(',').slice(start).map(Number)
  assert.equal(values[0], config.siteAltitude)
  assert.ok(Math.abs(values[1] - (config.siteAltitude + rec.frame.position.y)) < 1e-6)
  assert.equal(values[2], 0)
  assert.ok(Math.abs(values[3] - staticPressurePa(config.siteAltitude + rec.frame.position.y)!) < 1e-6)
})
