import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { emptyInput } from '../flight/recorder.ts'
import type { Config } from '../types.ts'
import { DT, initialFrame, step } from './index.ts'
import { finCenter } from './inertia.ts'
import { finLoads } from './loads.ts'

function manual(servo: Partial<Config['servo']> = {}): Config {
  const cfg = defaults()
  // Isolate the unloaded rate and delay by putting each axis through the
  // uniform-pressure centroid. Loaded actuators are tested separately.
  const hingePercent = Object.fromEntries(
    cfg.rocket.fins.map((fin) => {
      const aft = fin.points.map(([x]) => x)
      const first = Math.min(...aft)
      const center = finCenter(cfg.rocket, fin).offset - fin.offset
      return [fin.id, (100 * (center - first)) / (Math.max(...aft) - first)]
    }),
  )
  return {
    hingePercent,
    ...cfg,
    launcher: 'air',
    control: 'manual',
    airSpeed: 40,
    windSpeed: 0,
    servo: { ...cfg.servo, ...servo },
  }
}

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`)
}

const neutral = emptyInput()
const right = { ...neutral, yaw: 1 }
const left = { ...neutral, yaw: -1 }

test('unloaded default servo moves at 180°/s and stops exactly at full travel and neutral', () => {
  const cfg = manual()
  assert.equal(cfg.servo.model, 'rate')
  assert.equal(cfg.servo.speed, 180)
  const ticks = Math.ceil(cfg.finLimit / 1.8) + 1
  let frame = initialFrame(cfg)
  for (const input of [right, neutral]) {
    for (let tick = 1; tick <= ticks; tick++) {
      frame = step(cfg, frame, input)
      const travel = Math.min(tick * 1.8, cfg.finLimit)
      const angle = input.yaw ? travel : cfg.finLimit - travel
      near(frame.yaw, angle / cfg.finLimit)
      near(finLoads(cfg, frame)[0].angle, angle)
    }
  }
  near(frame.maxFinLoad, 0)
})

test('reversal starts from the applied position and crosses neutral at the same speed', () => {
  const cfg = manual({ speed: 100 })
  let frame = initialFrame(cfg)
  for (const [input, degrees] of [
    [right, 1],
    [right, 2],
    [left, 1],
    [left, 0],
    [left, -1],
  ] as const) {
    frame = step(cfg, frame, input)
    near(frame.yaw * cfg.finLimit, degrees)
    assert.equal(frame.servo?.target.yaw, input.yaw)
  }
})

test('30 ms of delay holds three ticks before rate-limited motion begins', () => {
  const cfg = manual({ model: 'delay', delayMs: 30, speed: 100 })
  let frame = initialFrame(cfg)
  for (const degrees of [0, 0, 0, 1, 2]) {
    frame = step(cfg, frame, right)
    assert.equal(frame.servo?.target.yaw, 1)
    near(finLoads(cfg, frame)[0].angle, degrees)
    assert.equal(frame.maxFinLoad > 0, degrees > 0)
  }
})

test('a one-tick pulse survives the delay even after the target returns to neutral', () => {
  const cfg = manual({ model: 'delay', delayMs: 30, speed: 100 })
  let frame = step(cfg, initialFrame(cfg), right)
  near(frame.yaw, 0)
  for (const degrees of [0, 0, 1, 0, 0]) {
    frame = step(cfg, frame, neutral)
    near(frame.yaw * cfg.finLimit, degrees)
    if (degrees) assert.equal(frame.servo?.target.yaw, 0)
  }
})

test('rotated fin sets share one interpolation factor bounded by the fastest moving hinge', () => {
  const cfg = manual({ speed: 90 })
  cfg.finLimit = 17
  cfg.rocket = {
    ...cfg.rocket,
    fins: cfg.rocket.fins.map((set, i) => ({ ...set, rotation: 0.37 + i * 0.41, count: 3 + i })),
  }
  let frame = initialFrame(cfg)
  for (const sign of [1, -1]) {
    const input = { ...neutral, pitch: 0.6 * sign, yaw: 0.8, roll: sign, power: 0.8 }
    // The lateral command has unit magnitude, sharing authority equally with roll.
    const target = { pitch: 0.24 * sign, yaw: 0.32, roll: 0.4 * sign }
    const goal = finLoads(cfg, { ...frame, ...target })
    for (let tick = 0; tick < 7; tick++) {
      const previous = frame
      const start = finLoads(cfg, previous)
      const distance = Math.max(...goal.map((fin, i) => Math.abs(fin.angle - start[i].angle)))
      const limit = cfg.servo.speed * DT
      const fraction = Math.min(1, limit / distance)
      frame = step(cfg, previous, input)
      assert.ok(frame.servo)
      for (const axis of ['pitch', 'yaw', 'roll'] as const) {
        near(frame.servo.target[axis], target[axis])
        near(frame[axis], previous[axis] + fraction * (target[axis] - previous[axis]))
      }
      finLoads(cfg, frame).forEach((fin, i) => {
        assert.ok(Math.abs(fin.angle - start[i].angle) <= limit + 1e-9)
      })
    }
  }
})

test('stepping two copies of a frame leaves queued commands independent', () => {
  const cfg = manual({ model: 'delay', delayMs: 30, speed: 100 })
  const fork = step(cfg, initialFrame(cfg), right)
  const original = structuredClone(fork)
  function branch(input: typeof right) {
    let frame = { ...fork }
    for (let i = 0; i < 4; i++) frame = step(cfg, frame, input)
    return frame
  }
  const continued = branch(right)
  near(continued.yaw * cfg.finLimit, 2)
  near(branch(left).yaw, 0)
  assert.deepEqual(fork, original)
  assert.deepEqual(branch(right), continued)
})

test('instant mode applies full travel, reversal and release on their input ticks', () => {
  const cfg = manual({ model: 'instant', speed: 90, delayMs: 30 })
  let frame = initialFrame(cfg)
  for (const input of [right, left, neutral]) {
    frame = step(cfg, frame, input)
    near(frame.yaw, input.yaw)
    near(finLoads(cfg, frame)[0].angle, cfg.finLimit * input.yaw)
  }
})
