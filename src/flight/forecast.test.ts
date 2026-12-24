import assert from 'node:assert/strict'
import { test } from 'node:test'
import { norm, sub } from '../physics/vector.ts'
import type { Vec } from '../types.ts'
import { extendForecast, forecast } from './forecast.ts'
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
    path.points.forEach((point, i) => {
      const time = rec.frame.time + (15 * i) / (path.points.length - 1)
      samePosition(point, targetPosition(target, time))
    })
  }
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
  rec.seek(hit.time - 0.01)
  const before = structuredClone(rec)
  const { balloons } = forecast(rec, both)
  assert.deepEqual(
    balloons.map((b) => b.id),
    [target.id],
  )
  samePosition(balloons[0].points[0], targetPosition(target, rec.frame.time))
  assert.deepEqual(structuredClone(rec), before)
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
