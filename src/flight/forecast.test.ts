import assert from 'node:assert/strict'
import { test } from 'node:test'
import { norm, sub } from '../physics/vector.ts'
import type { Vec } from '../types.ts'
import { extendForecast, forecast, targetReadings } from './forecast.ts'
import { defaults, targetPosition, type Target } from './models.ts'
import { Recorder } from './recorder.ts'

const rocketOnly = { showPrediction: true, showTargetPaths: false }
const balloonsOnly = { showPrediction: false, showTargetPaths: true }
const both = { showPrediction: true, showTargetPaths: true }
const drift: Target = {
  id: 'drift',
  color: '#fc5931',
  motion: 'steady',
  speed: 3,
  bearing: 90,
  altitude: 115,
  east: 95,
  north: 230,
}

function flight(...targets: Target[]) {
  return new Recorder(
    {
      ...defaults(),
      launcher: 'air',
      control: 'manual',
      recovery: 'off',
      airAltitude: 30,
      airSpeed: 40,
      elevation: 5,
      azimuth: 141,
      windSpeed: 0,
    },
    targets,
  )
}

function samePosition(actual: Vec, expected: Vec) {
  const distance = norm(sub(actual, expected))
  assert.ok(distance < 1e-8, `path point missed by ${distance} m`)
}

test('rocket and balloon paths can be enabled independently before launch', () => {
  const rec = flight(drift)
  const { rocket, balloons } = forecast(rec, both)
  assert.ok(rocket.length > 1)
  assert.deepEqual(rocket[0], rec.frame.position)
  assert.equal(balloons.length, 1)
  assert.deepEqual(forecast(rec, rocketOnly), { rocket, balloons: [] })
  assert.deepEqual(forecast(rec, balloonsOnly), { rocket: [], balloons })
  assert.deepEqual(forecast(rec, { showPrediction: false, showTargetPaths: false }), {
    rocket: [],
    balloons: [],
  })
  rec.toggle()
  rec.tick(30)
  assert.ok(rec.frame.landed)
  samePosition(rocket.at(-1)!, rec.frame.position)
})

test('a live forecast reaches the actual touchdown without changing recorder state', () => {
  const rec = flight(drift)
  rec.toggle()
  rec.input.yaw = 1
  rec.tick(0.05)
  const before = structuredClone(rec)
  const { rocket } = forecast(rec, both)
  assert.deepEqual(structuredClone(rec), before)
  assert.deepEqual(rocket[0], rec.frame.position)
  rec.tick(30)
  assert.ok(rec.frame.landed && rec.frame.time < 30)
  samePosition(rocket.at(-1)!, rec.frame.position)
  assert.deepEqual(forecast(rec, rocketOnly).rocket, [])
})

test('a flight at the simulation time limit has no further rocket path', () => {
  const rec = flight()
  rec.toggle()
  rec.frame.time = 600
  assert.ok(rec.complete && !rec.frame.landed)
  assert.deepEqual(forecast(rec, rocketOnly).rocket, [])
})

test('a brief maneuver between forecasts changes the path even after the stick returns to neutral', () => {
  const rec = flight()
  rec.toggle()
  rec.tick(0.05)
  const straight = forecast(rec, rocketOnly).rocket
  rec.input.yaw = 1
  rec.tick(0.12)
  rec.input.yaw = 0
  rec.tick(0.05)
  const updated = forecast(rec, rocketOnly).rocket
  assert.deepEqual(updated[0], rec.frame.position)
  assert.notDeepEqual(updated.at(-1), straight.at(-1))
  rec.tick(30)
  samePosition(updated.at(-1)!, rec.frame.position)
})

test('a paused forecast responds to a new angle target and to switching back to direct fins', () => {
  const rec = flight()
  rec.setAngleMode(true)
  rec.setAngleStep(300)
  rec.toggle()
  rec.tick(0.21)
  rec.pause()
  const held = forecast(rec, rocketOnly).rocket
  rec.nudge('yaw', -1)
  const changed = forecast(rec, rocketOnly).rocket
  assert.notDeepEqual(changed.at(-1), held.at(-1))
  rec.setAngleMode(false)
  const direct = forecast(rec, rocketOnly).rocket
  assert.notDeepEqual(direct.at(-1), changed.at(-1))
  assert.notDeepEqual(direct.at(-1), held.at(-1))
  assert.equal(rec.frame.time, 0.21)
  rec.toggle()
  rec.tick(30)
  assert.ok(rec.frame.landed)
  samePosition(direct.at(-1)!, rec.frame.position)
})

test('replay uses the command that produced the cursor frame and ignores a later reversal', () => {
  const live = flight()
  const replay = flight()
  for (const rec of [live, replay]) {
    rec.toggle()
    rec.input.yaw = 1
    rec.tick(0.05)
  }
  const expected = forecast(live, rocketOnly).rocket
  replay.input.yaw = -1
  replay.tick(30)
  assert.ok(replay.frame.landed)
  assert.notDeepEqual(replay.frame.position, expected.at(-1))
  replay.seek(0.05)
  const before = structuredClone(replay.run)
  assert.deepEqual(forecast(replay, rocketOnly).rocket, expected)
  assert.deepEqual(replay.run, before)
})

test('moving balloons follow their paths for 15 seconds, including random drift at zero speed', () => {
  const still = { ...drift, id: 'still', speed: 0 }
  const wander = { ...still, id: 'wander', motion: 'random' as const }
  const rec = flight(still, drift, wander)
  rec.toggle()
  rec.tick(0.73)
  const { balloons } = forecast(rec, balloonsOnly)
  assert.equal(balloons.length, 2)
  for (const target of [drift, wander]) {
    const path = balloons.find((b) => b.id === target.id)
    assert.ok(path && path.points.length > 1)
    const marks = path.points.filter((p) => p.secondsAhead)
    assert.deepEqual(
      marks.map((p) => p.secondsAhead),
      [1, 2, 3],
    )
    marks.forEach((p, i) => samePosition(p, targetPosition(target, rec.frame.time + i + 1)))
    path.points.forEach((point, i) => {
      const time = rec.frame.time + (15 * i) / (path.points.length - 1)
      samePosition(point, targetPosition(target, time))
    })
  }
})

test('time circles follow the current frame through cached playback, rewind and landing', () => {
  const rec = new Recorder({ ...defaults(), recovery: 'off' })
  const marks = () => forecast(rec, rocketOnly).rocket.filter((p) => p.secondsAhead)
  const initial = marks()
  assert.deepEqual(
    initial.map((p) => p.secondsAhead),
    [1, 2, 3],
  )
  rec.toggle()
  rec.tick(0.37)
  const shifted = marks()
  assert.deepEqual(
    shifted.map((p) => p.secondsAhead),
    [1, 2, 3],
  )
  rec.tick(30)
  const end = rec.frame.time
  for (const [i, mark] of shifted.entries()) {
    const recorded = rec.run.frames[37 + (i + 1) * 100].position
    assert.ok(norm(sub(mark, recorded)) < 0.05)
    assert.equal('secondsAhead' in recorded, false)
  }
  assert.deepEqual(marks(), [])
  rec.seek(end - 1.99)
  assert.deepEqual(
    marks().map((p) => p.secondsAhead),
    [1],
  )
  rec.seek(end - 2)
  const last = marks()
  assert.deepEqual(
    last.map((p) => p.secondsAhead),
    [1, 2],
  )
  samePosition(last[1], rec.latest.position)
  rec.seek(0)
  assert.deepEqual(marks(), initial)
})

test('balloon paths disappear on contact and reappear when rewound before the pop', () => {
  const target = { ...drift, speed: 1, east: 0, north: 0, altitude: 25 }
  const rec = new Recorder({ ...defaults(), windSpeed: 0, elevation: 90 }, [target])
  rec.toggle()
  rec.tick(1)
  const hit = rec.run.contacts.get(target.id)
  assert.ok(hit)
  rec.seek(hit.time)
  assert.deepEqual(forecast(rec, balloonsOnly).balloons, [])
  assert.deepEqual(targetReadings(rec), [])
  rec.seek(hit.time - 0.01)
  const before = structuredClone(rec)
  const { balloons } = forecast(rec, both)
  assert.deepEqual(
    balloons.map((b) => b.id),
    [target.id],
  )
  samePosition(balloons[0].points[0], targetPosition(target, rec.frame.time))
  assert.equal(targetReadings(rec)[0].target, target)
  assert.deepEqual(structuredClone(rec), before)
})

test('target readings interpolate moving balloons between samples and follow the cursor', () => {
  // Cross the flight path at 0.93 s, between the 0.91 and 0.96 s forecast samples.
  const reference = flight()
  reference.toggle()
  reference.tick(0.93)
  const { x, y, z } = reference.frame.position
  const moving = { ...drift, speed: 35, east: x - 35 * 0.93, altitude: y, north: -z }
  const still = { ...moving, id: 'still', speed: 0 }
  const rec = flight(moving, still)
  const initial = targetReadings(rec)
  assert.equal(targetReadings(rec), initial)
  assert.ok(Math.abs(initial[0].closestSeconds! - 0.93) < 0.001)
  assert.ok(initial[1].closestSeconds !== null && initial[1].closestSeconds < initial[0].closestSeconds!)
  assert.equal(forecast(rec, balloonsOnly).rocket.length, 0)
  rec.toggle()
  rec.tick(0.23)
  const [reading] = targetReadings(rec)
  samePosition(reading.position, targetPosition(moving, 0.23))
  assert.equal(reading.distance, norm(sub(rec.frame.position, reading.position)))
  assert.equal(reading.speedSeconds, reading.distance / rec.frame.speed)
  assert.ok(Math.abs(reading.closestSeconds! - 0.7) < 0.001)
  rec.tick(30)
  const [remaining] = targetReadings(rec)
  assert.equal(remaining.target, still)
  assert.equal(remaining.number, 2)
  assert.equal(remaining.lead, null)
  assert.equal(remaining.closestSeconds, null)
  assert.equal(remaining.speedSeconds, null)
})

test('lead markers use cumulative forecast travel and follow balloon motion through rewind', () => {
  // Set the balloon's range at 1 s to the length of the first second of flight.
  const path = forecast(flight(), rocketOnly).rocket
  let travel = 0
  for (let i = 1; i < path.length; i++) {
    travel += norm(sub(path[i], path[i - 1]))
    if (path[i].secondsAhead === 1) break
  }
  const moving = { ...drift, east: travel - drift.speed, north: 0, altitude: 30 }
  const still = { ...moving, id: 'still', speed: 0 }
  const rec = flight(moving, still)
  const [a, b] = targetReadings(rec)
  assert.ok(a.lead && b.lead && b.lead.seconds < a.lead.seconds)
  assert.ok(Math.abs(a.lead.seconds - 1) < 1e-8)
  samePosition(a.lead.position, targetPosition(moving, 1))
  samePosition(b.lead.position, b.position)
  rec.toggle()
  rec.tick(0.23)
  const { lead } = targetReadings(rec)[0]
  assert.ok(lead)
  samePosition(lead.position, targetPosition(moving, rec.frame.time + lead.seconds))
  rec.tick(30)
  rec.seek(0.23)
  assert.deepEqual(targetReadings(rec)[0].lead, lead)
})

test('lead markers account for acceleration from rest and stop at the first parachute', () => {
  const config = defaults()
  const target = { ...drift, east: 40, north: 30, altitude: 35 }
  const pad = new Recorder(config, [target])
  assert.equal(pad.frame.speed, 0)
  assert.ok(targetReadings(pad)[0].lead)
  const rec = new Recorder(
    { ...config, recovery: 'dual', drogue: { ...config.drogue, trigger: 'timer', time: 0.6 } },
    [target],
  )
  assert.equal(targetReadings(rec)[0].lead, null)
  rec.toggle()
  rec.tick(0.65)
  assert.ok(rec.frame.drogue)
  assert.equal(targetReadings(rec)[0].lead, null)
})

test('a torn canopy restarts free-flight predictions without stale deployment data', () => {
  const config = defaults()
  const rec = new Recorder(
    {
      ...config,
      launcher: 'air',
      airAltitude: 500,
      airSpeed: 150,
      elevation: 0,
      windSpeed: 0,
      recovery: 'single',
      main: { ...config.main, trigger: 'timer', time: 0.01 },
    },
    [{ ...drift, east: 200, north: 0, altitude: 500, speed: 0 }],
  )
  assert.equal(targetReadings(rec)[0].lead, null)
  rec.toggle()
  rec.tick(0.3)
  assert.ok(rec.frame.mainTorn)
  const prediction = targetReadings(rec)[0].lead
  assert.ok(prediction)
  rec.seek(0.01)
  assert.equal(targetReadings(rec)[0].lead, null)
  rec.seek(0.3)
  assert.deepEqual(targetReadings(rec)[0].lead, prediction)
})

test('readings distinguish a closest point now from unavailable times and extend with the forecast', () => {
  const behind = flight({ ...drift, east: -125, speed: 0, altitude: 30 })
  assert.equal(targetReadings(behind)[0].closestSeconds, 0)
  const rec = new Recorder({ ...defaults(), control: 'waypoints' }, [drift])
  const [early] = targetReadings(rec)
  assert.equal(early.speedSeconds, null)
  assert.equal(early.closestSeconds, 30)
  const first = forecast(rec, rocketOnly)
  assert.ok(extendForecast(rec))
  const [later] = targetReadings(rec)
  assert.ok(later.closestSeconds! > early.closestSeconds)
  assert.ok(forecast(rec, rocketOnly).rocket.length > first.rocket.length)
  assert.equal(targetReadings(rec)[0], later)
})

test('long waypoint forecasts progressively reach the same landing as automatic recovery', () => {
  const rec = new Recorder({ ...defaults(), control: 'waypoints' })
  const early = forecast(rec, rocketOnly)
  assert.equal(forecast(rec, rocketOnly), early)
  let chunks = 0
  while (extendForecast(rec)) assert.ok(++chunks < 61)
  assert.ok(chunks > 0)
  const all = forecast(rec, rocketOnly)
  assert.ok(all.rocket.length > early.rocket.length)
  assert.equal(rec.index, 0)
  assert.equal(rec.run.inputs.length, 0)
  rec.toggle()
  rec.tick(1)
  const remaining = forecast(rec, rocketOnly)
  assert.deepEqual(remaining.rocket[0], rec.frame.position)
  assert.equal(remaining.rocket.at(-1), all.rocket.at(-1))
  rec.tick(600)
  assert.ok(rec.frame.landed && rec.frame.main && rec.frame.waypoint > 0)
  samePosition(all.rocket.at(-1)!, rec.frame.position)
})

test('the preflight preview stops invalidating the cache when a held fin reaches its target', () => {
  const rec = flight()
  rec.input.yaw = 1
  rec.tick(0.2)
  const prediction = forecast(rec, rocketOnly)
  rec.tick(0.1)
  assert.equal(forecast(rec, rocketOnly), prediction)
  rec.release()
  assert.notEqual(forecast(rec, rocketOnly), prediction)
})
