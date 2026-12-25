import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaults } from '../flight/models.ts'
import { emptyInput, Recorder } from '../flight/recorder.ts'
import { resume, sessionData } from '../flight/cache.ts'
import { defaultView } from '../scene/camera.ts'
import { airframe } from './airframe.ts'
import { initialFrame, step, DT } from './index.ts'
import { finLoads, finPeaks } from './loads.ts'
import { flightCsv } from './csv.ts'
import { finSetLabels } from './finLabels.ts'
import { bodyAxes, dot, norm } from './vector.ts'
import type { Config } from '../types.ts'

function manual(): Config {
  return { ...defaults(), launcher: 'air', airSpeed: 40, windSpeed: 0, control: 'manual' }
}
function near(actual: number, expected: number, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) < tolerance, `expected ${expected}, got ${actual}`)
}

test('duplicate set names keep distinct UI and CSV labels in model order, including inactive sets', async () => {
  const cfg = manual()
  const base = cfg.rocket.fins[0]
  const sets = ['Tail', 'Tail (1)', 'Tail', 'Front', 'Tail', 'Tail (2)'].map((name, i) => ({
    ...base,
    id: 'set-' + i,
    freeform: i < 4,
    name,
    count: 2,
  }))
  const original = structuredClone(sets)
  cfg.rocket = { ...cfg.rocket, fins: sets }
  cfg.finIds = [sets[2].id]
  const labels = finSetLabels(sets)
  assert.deepEqual(
    sets.map(({ id }) => labels.get(id)),
    ['Tail (2)', 'Tail (1)', 'Tail (3)', 'Front', 'Tail (4)', 'Tail (2) (1)'],
  )
  const frame = { ...initialFrame(cfg), yaw: 1, finPressure: 1 }
  const [head, values] = (await flightCsv(cfg, [frame]).text()).split('\r\n')
  const header = head.split(',').map((s) => s.replaceAll('"', ''))
  const row = values.split(',')
  assert.equal(row.length, header.length)
  assert.equal(new Set(header).size, header.length)
  const fins = finLoads(cfg, frame)
  for (const [suffix, field] of [
    [' [deg]', 'angle'],
    [' normal [N]', 'normal'],
  ] as const) {
    const start = header.indexOf('Tail (2) 1' + suffix)
    assert.ok(start >= 0)
    for (const [i, fin] of fins.entries()) {
      assert.equal(header[start + i], labels.get(fin.id) + ' ' + fin.index + suffix)
      near(Number(row[start + i]), fin[field], 1e-7)
    }
  }
  assert.deepEqual(sets, original)
})

test('a short steering pulse survives the tick boundary, seek, storage and CSV export', async () => {
  const cfg = { ...manual(), launcher: 'rail' as const, elevation: 56, azimuth: 2 }
  const rec = new Recorder(cfg)
  rec.toggle()
  rec.tick(1)
  const straight = step(cfg, rec.frame, emptyInput())
  rec.input.yaw = 1
  assert.equal(rec.tick(DT), true)
  const peak = rec.frame
  assert.equal(peak.time, 1.01)
  assert.ok(peak.lateralG > straight.lateralG && peak.g > straight.g)
  near(peak.g, Math.hypot(peak.axialG, peak.lateralG))
  rec.input.yaw = 0
  rec.tick(DT)
  assert.equal(rec.frame.maxFinLoad, 0)
  const peaks = finPeaks(cfg, rec.run.frames)
  assert.equal(peaks[0].time, peak.time)
  // Opposite blades can see different pressures while moving in crossflow.
  const samples = finLoads(cfg, peak)
  assert.equal(peaks[0].peak, Math.abs(samples[0].normal))
  assert.equal(Math.max(...peaks.map((p) => p.peak)), peak.maxFinLoad)
  assert.equal(peaks[1].peak, 0)
  rec.seek(1.01)
  const saved = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
  const restored = resume(saved, { rockets: [cfg.rocket], motors: [cfg.motor] })!.rec
  assert.deepEqual(restored.frame, peak)
  const rows = (await flightCsv(cfg, restored.run.frames).text()).split('\r\n')
  const header = rows[0].split(',').map((s) => s.replaceAll('"', ''))
  const row = rows[102].split(',')
  assert.equal(header.length, row.length)
  for (const [key, expected] of Object.entries({
    time_s: peak.time,
    specific_g: peak.g,
    load_mass_kg: peak.loadMass,
    airspeed_m_s: peak.airspeed,
    impulse_N_s: peak.impulse,
    thrust_N: peak.thrust,
    axial_g: peak.axialG,
    lateral_g: peak.lateralG,
    max_fin_normal_N: peak.maxFinLoad,
    servo_speed_deg_s: 180,
    command_delay_ms: 0,
    yaw_requested: 1,
    yaw: 0.09,
    'Tail fins 1 [deg]': 1.8,
    'Tail fins 1 normal [N]': samples[0].normal,
    'Tail fins 3 normal [N]': samples[2].normal,
  }))
    near(Number(row[header.indexOf(key)]), expected, 1e-7)
})

test('opposed, rotated and mixed fins reproduce both transverse components even at the turn cap', () => {
  for (const count of [3, 4, 5])
    for (const speed of [32, 180]) {
      const cfg = manual()
      cfg.airSpeed = speed
      cfg.rocket = { ...cfg.rocket, fins: cfg.rocket.fins.map((f) => ({ ...f, rotation: 0.37, count })) }
      const prev = { ...initialFrame(cfg), bank: 53 }
      const frame = step(cfg, prev, { ...emptyInput(), yaw: 1, pitch: -1, roll: 0.25 })
      const { pitchAxis, yawAxis } = bodyAxes(
        prev.direction,
        cfg.azimuth,
        prev.bank,
        prev.referenceRight,
      )
      const hinges = airframe(cfg).hinges
      const fins = finLoads(cfg, frame)
      near(
        fins.reduce((sum, f, i) => sum + f.normal * Math.sin(hinges[i].angle), 0),
        dot(frame.steeringForce!, pitchAxis),
      )
      near(
        fins.reduce((sum, f, i) => sum + f.normal * Math.cos(hinges[i].angle), 0),
        dot(frame.steeringForce!, yawAxis),
      )
      assert.equal(frame.maxFinLoad, Math.max(...fins.map((f) => Math.abs(f.normal))))
      assert.ok(fins.every((f) => Math.abs(f.angle) <= cfg.finLimit))
    }
})

test('roll gives opposing local loads without adding translational acceleration', () => {
  const cfg = manual()
  const start = initialFrame(cfg)
  const neutral = step(cfg, start, emptyInput())
  const roll = step(cfg, start, { ...emptyInput(), roll: 1 })
  const reverse = step(cfg, start, { ...emptyInput(), roll: -1 })
  assert.equal(norm(roll.steeringForce!), 0)
  assert.equal(roll.g, neutral.g)
  assert.ok(roll.maxFinLoad > 0)
  const positive = finLoads(cfg, roll),
    negative = finLoads(cfg, reverse)
  positive.forEach((fin, i) => {
    near(fin.normal, -negative[i].normal)
    near(fin.angle, cfg.servo.speed * DT)
  })
  assert.equal(positive[0].normal, positive[2].normal)
  assert.ok(positive[0].normal < positive[4].normal && positive[4].normal < 0)
  assert.ok(roll.rotation!.rate.roll > 0 && reverse.rotation!.rate.roll < 0)
})

test('fin force respects speed, deflection, selection, guide, recovery and waypoint commands', () => {
  const cfg = manual()
  // Isolate force scaling from transit time by using the instant model.
  cfg.servo.model = 'instant'
  cfg.finIds = cfg.finIds.slice(0, 1)
  const prev = initialFrame(cfg)
  const turn = { ...emptyInput(), yaw: 1 }
  const full = step(cfg, prev, turn)
  const half = step(cfg, prev, { ...turn, power: 0.5 })
  const slow = step(cfg, initialFrame({ ...cfg, airSpeed: 20 }), turn)
  near(full.maxFinLoad / half.maxFinLoad, 2, 0.0001)
  near(full.maxFinLoad / slow.maxFinLoad, 4, 0.0001)
  assert.ok(
    finLoads(cfg, full)
      .slice(4)
      .every((f) => !f.active && !f.normal && !f.angle),
  )
  for (const condition of [{ onGuide: true }, { main: true }, { drogue: true }]) {
    assert.equal(step(cfg, { ...prev, ...condition }, turn).maxFinLoad, 0)
  }
  assert.equal(step({ ...cfg, control: 'off' }, prev, turn).maxFinLoad, 0)
  assert.equal(step({ ...cfg, finLimit: 0 }, prev, turn).maxFinLoad, 0)
  const auto = step({ ...cfg, control: 'waypoints' }, prev, emptyInput())
  assert.ok(auto.maxFinLoad > 0)
})
