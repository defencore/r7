import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { emptyInput, Recorder } from '../flight/recorder.ts'
import { resume, sessionData } from '../flight/cache.ts'
import { defaultView } from '../scene/camera.ts'
import { flightCsv } from './csv.ts'
import { initialFrame, step } from './index.ts'
import { norm, sub } from './vector.ts'
import { sampleWind, windSpeedAt, windVector } from './wind.ts'

const cfg = {
  ...defaults(),
  launcher: 'air' as const,
  airAltitude: 500,
  airSpeed: 30,
  windSpeed: 2,
  windSpeedAt1km: 12,
}
const position = { x: 0, y: 0, z: 0 }

test('wind interpolates above the field and older recordings ignore optional variation', () => {
  for (const [y, expected] of [
    [-100, 2],
    [0, 2],
    [500, 7],
    [1000, 12],
    [5000, 12],
  ]) {
    assert.equal(windSpeedAt(cfg, { ...position, y }, 3, 19), expected)
    assert.equal(windSpeedAt({ ...cfg, windGust: 3 }, { ...position, y }, 3, 18), 2)
  }
  assert.equal(windSpeedAt({ ...cfg, windSpeedAt1km: 0 }, { ...position, y: 1000 }, 1, 19), 0)
})

test('the local wind determines sampled airspeed at release and during a gust', () => {
  const config = { ...cfg, windGust: 4 }
  const first = initialFrame(config)
  const steady = step(cfg, initialFrame(cfg), emptyInput())
  let frame = first
  for (let i = 0; i < 100; i++) {
    const wind = windVector(config, frame.position, frame.time, 19)
    assert.ok(Math.abs(norm(sub(frame.velocity, wind)) - frame.airspeed) < 1e-10)
    assert.ok(Math.abs(sampleWind(config, frame, 19) - sampleWind(cfg, frame, 19)) <= 4)
    frame = step(config, frame, emptyInput())
    if (!i) assert.notDeepEqual(frame.velocity, steady.velocity)
  }
  const tube = { ...config, launcher: 'tube' as const, railLength: 10 }
  const start = initialFrame(tube)
  assert.equal(start.airspeed, 0)
  assert.deepEqual(
    step(tube, start, emptyInput()),
    step({ ...tube, windGust: 0, windSpeedAt1km: 0, windSpeed: 0 }, start, emptyInput()),
  )
})

test('gusts are repeatable across playback rates, session restoration and CSV', async () => {
  const config = { ...cfg, windGust: 4 }
  const rec = new Recorder(config)
  rec.toggle()
  rec.tick(2)
  const again = new Recorder(config)
  again.rate = 10
  again.toggle()
  again.tick(0.2)
  assert.deepEqual(rec.run.frames, again.run.frames)
  const catalog = { rockets: [cfg.rocket], motors: [cfg.motor] }
  const restored = resume(JSON.parse(JSON.stringify(sessionData(rec, defaultView))), catalog)!.rec
  assert.deepEqual(rec.run.frames, restored.run.frames)
  const csv = await flightCsv(config, rec.run.frames).text()
  const rows = csv.trim().split('\r\n')
  const last = rows.at(-1)!.split(',')
  const header = rows[0].split(',')
  assert.equal(last.length, header.length)
  assert.ok(
    Math.abs(
      Number(last[header.indexOf('"local_wind_speed_m_s"')]) - sampleWind(config, rec.frame, 19),
    ) < 1e-6,
  )
  assert.equal(last[header.indexOf('"wind_speed_m_s"')], '2')
})

test('variable wind at touchdown uses the final height and partial interval', () => {
  const config = { ...cfg, elevation: 0, windGust: 4 }
  const prev = {
    ...initialFrame(config),
    position: { x: 0, y: 0.12, z: 0 },
    velocity: { x: 10, y: -5, z: 0 },
  }
  const contact = step(config, prev, emptyInput())
  assert.ok(contact.landed && contact.contactTime! > 0 && contact.contactTime! < contact.time)
  const breeze = windVector(config, contact.position, contact.contactTime!, 19)
  assert.ok(Math.abs(contact.airspeed - norm(sub(contact.velocity, breeze))) < 1e-12)
})
