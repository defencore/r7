import assert from 'node:assert/strict'
import { test } from 'node:test'
import { motors, rockets } from '../data/examples.ts'
import { defaults, preset } from '../flight/models.ts'
import { emptyInput } from '../flight/recorder.ts'
import type { Config } from '../types.ts'
import { remainingBody } from './airflow.ts'
import { finKey } from './fins.ts'
import { initialFrame, step } from './index.ts'
import { finLoads } from './loads.ts'
import { dot, norm, sub } from './vector.ts'

const idle = emptyInput()

function release(airSpeed: number): Config {
  const cfg = defaults()
  return {
    ...cfg,
    launcher: 'air',
    airAltitude: 250,
    airSpeed,
    azimuth: 90,
    elevation: 0,
    windSpeed: 0,
    control: 'manual',
    finIds: cfg.finIds.slice(0, 1),
    finLimit: 20,
    servo: { ...cfg.servo, model: 'instant' },
    recovery: 'off',
  }
}

test('an aft-only yaw command initially pushes the tail opposite to the nose rotation', () => {
  const cfg = release(30)
  const start = initialFrame(cfg)
  const input = { ...idle, yaw: 0.5 }
  const frame = step(cfg, start, input)
  const right = start.referenceRight
  assert.ok(dot(frame.steeringForce!, right) < 0)
  assert.ok(frame.rotation!.rate.yaw > 0)
  assert.ok(dot(frame.direction, right) > 0)
  assert.ok(dot(sub(frame.velocity, start.velocity), right) < 0)
  const replay = step(cfg, initialFrame(cfg, 13), input, 13)
  assert.ok(dot(replay.steeringForce!, right) > 0)
  assert.ok(replay.rotation!.rate.yaw > 0)
})

test('a command on the lost yaw pair cannot weaken the surviving pitch pair', () => {
  const cfg = release(240)
  const yaw = { ...idle, yaw: 1 }
  const loss = step(cfg, step(cfg, initialFrame(cfg), yaw), yaw)
  const survivors = finLoads(cfg, loss).filter((f) => f.active && !f.detached)
  assert.deepEqual(
    survivors.map((f) => f.index),
    [2, 4],
  )

  const pitch = { ...idle, pitch: 0.4 }
  const a = step(cfg, loss, pitch)
  const b = step(cfg, loss, { ...pitch, yaw: 0.85 })
  const loadsA = finLoads(cfg, a)
  const loadsB = finLoads(cfg, b)
  for (const { index } of survivors) {
    const left = loadsA[index - 1]
    const right = loadsB[index - 1]
    assert.ok(Math.abs(left.angle - right.angle) < 1e-9)
    assert.ok(Math.abs(left.normal) > 0)
    assert.ok(Math.abs(left.normal - right.normal) < 1e-9)
  }
  assert.ok(norm(sub(a.steeringForce!, b.steeringForce!)) < 1e-9)
  assert.ok(norm(sub(a.velocity, b.velocity)) < 1e-9)
  for (const axis of ['pitch', 'yaw', 'roll'] as const) {
    assert.ok(Math.abs(a.rotation!.rate[axis] - b.rotation!.rate[axis]) < 1e-9)
  }
})

// Start each comparison with the same attitude and zero rates, so the impulse
// that removed the blades cannot affect the measured response to the wind.
function crosswindAfterLoss(...indices: number[]) {
  // Keep gravity axial. With unequal pitch/yaw inertias, even a slight
  // gravity-induced pitch rate can couple with yaw to produce real roll.
  const cfg = { ...release(50), elevation: 90, windSpeed: 4, windAzimuth: 180 }
  const frame = initialFrame(cfg)
  frame.finFlow = Object.fromEntries(
    indices.map((index) => [
      finKey(cfg.finIds[0], index),
      { detached: true, detachedAt: 0, stalled: false, efficiency: 0 },
    ]),
  )
  frame.mass = remainingBody(cfg.rocket, frame.finFlow).dryMass + cfg.motor.mass
  return step(cfg, frame, idle).rotation!.rate
}

test('only the tail pair facing the crosswind restores yaw with neutral controls', () => {
  const withoutYaw = crosswindAfterLoss(1, 3)
  const withoutPitch = crosswindAfterLoss(2, 4)
  assert.ok(withoutPitch.yaw < 0)
  assert.ok(Math.abs(withoutYaw.yaw) < Math.abs(withoutPitch.yaw) / 2)
  assert.ok(Math.abs(withoutYaw.roll) < 1e-9 && Math.abs(withoutPitch.roll) < 1e-9)
})

test('mirror-image losses reverse the passive roll response to the same crosswind', () => {
  const a = crosswindAfterLoss(1)
  const b = crosswindAfterLoss(3)
  assert.ok(a.roll * b.roll < 0)
})

test('one blade or an opposite pair cannot steer along an unsupported axis before a stall', () => {
  for (const count of [1, 2]) {
    const cfg = release(40)
    const tail = { ...cfg.rocket.fins[0], rotation: 0, count }
    cfg.rocket = { ...cfg.rocket, fins: [tail] }
    const initial = initialFrame(cfg)
    const pitch = step(cfg, initial, { ...idle, pitch: 1 })
    assert.equal(pitch.finPressure, 0)
    assert.deepEqual(pitch.velocity, step(cfg, initial, idle).velocity)
    assert.ok(norm(step(cfg, initial, { ...idle, yaw: 1 }).steeringForce!) > 0)
  }
})

test('a lone fin stays stable in roll as the body swings through broadside flow', () => {
  const cfg = {
    ...release(500),
    ...preset(
      rockets.find((rocket) => rocket.name === 'Kestrel')!,
      motors,
    ),
    finLimit: 40,
    airAltitude: 500,
  }
  let previous = initialFrame(cfg)
  const pulse = { ...idle, pitch: 1 }
  for (let i = 0; i < 200; i++) {
    const frame = step(cfg, previous, i < 20 ? pulse : idle)
    if (!i) assert.equal(frame.events.filter((event) => event.endsWith(' detached')).length, 2)
    const old = previous.rotation!.rate
    const rate = frame.rotation!.rate
    // Mirrored losses leave a symmetry plane. Roundoff must not start
    // a new spin, and a stopped simulation must not count as stable.
    assert.equal(frame.time, (i + 1) / 100)
    assert.ok(Math.abs(rate.roll) < 1e-9)
    // Numerical overshoot previously reversed the saturated rates every
    // other sample while turning, long after the command had ended.
    assert.ok(rate.roll * old.roll > -0.95 * (10 * Math.PI) ** 2)
    assert.ok(rate.pitch * old.pitch + rate.yaw * old.yaw > -0.95 * Math.PI ** 2)
    previous = frame
  }
})
