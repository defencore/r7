import assert from 'node:assert/strict'
import { test } from 'node:test'
import { initialFrame } from '../physics/index.ts'
import type { Frame } from '../types.ts'
import { defaults } from './models.ts'
import { chartScale, traces, traceY } from './traces.ts'

const pad = initialFrame(defaults())
const frame = (y: number, speed: number, g: number) => ({
  ...pad,
  position: { ...pad.position, y },
  speed,
  g,
})

test('traces handle an empty timeline, one frame and a constant signal', () => {
  assert.deepEqual(traces([], 0).g, { minimum: 0, peak: 0, indices: [] })
  assert.deepEqual(traces([pad], 0).g, { minimum: 1, peak: 1, indices: [0] })
  const frames = [pad, pad, pad, pad]
  assert.deepEqual(traces(frames, 1).g.indices, [0, 3])
  assert.deepEqual(traces(frames, 50).g.indices, [0, 1, 2, 3])
})

test('one column retains separate one-tick peaks, dips and both endpoints in time order', () => {
  const frames = Array<Frame>(60001).fill(frame(40, 60, 1))
  frames[4] = frame(40, 60, 30)
  frames[8192] = frame(250, 1, 1)
  frames[35007] = frame(10, 60, 0)
  frames[59999] = frame(40, 102, 1)
  assert.deepEqual(traces(frames, 1), {
    altitude: { minimum: 10, peak: 250, indices: [0, 8192, 35007, 60000] },
    speed: { minimum: 1, peak: 102, indices: [0, 8192, 59999, 60000] },
    g: { minimum: 0, peak: 30, indices: [0, 4, 35007, 60000] },
  })
})

test('a descending launch keeps the initial peak and a short dip below zero', () => {
  const frames = [frame(0, 0, 1), frame(-10, 9, 1), frame(-24, 8, 1), frame(-12, 6, 1)]
  const { altitude, speed } = traces(frames, 1)
  assert.deepEqual(altitude, { minimum: -24, peak: 0, indices: [0, 2, 3] })
  const y = traceY(altitude.minimum, altitude.peak, true)
  assert.deepEqual([y(0), y(-12), y(-24)], [50, 75, 100])
  assert.equal(traceY(speed.minimum, speed.peak, true)(0), y(0))
  assert.equal(traceY(speed.minimum, speed.peak, false)(0), 100)
  assert.equal(traceY(0, 0, true)(0), 50)
})

test('chart ticks include zero and bound mixed, negative, flat and positive signals', () => {
  assert.deepEqual(chartScale(0, 0).ticks, [0, 0.0025, 0.005, 0.0075, 0.01])
  assert.deepEqual(chartScale(1, 175).ticks, [0, 50, 100, 150, 200])
  for (const [minimum, peak] of [
    [-9876, 240],
    [-60, -20],
    [-0.00049, 0],
    [-20, 20],
  ]) {
    const { ticks, fraction } = chartScale(minimum, peak)
    assert.ok(ticks.includes(0))
    assert.ok(ticks[0] <= minimum && ticks.at(-1)! >= peak)
    assert.ok(fraction(minimum) >= 0 && fraction(peak) <= 1)
    const y = traceY(minimum, peak, true)
    assert.ok(y(minimum) <= 100 && y(peak) >= 0 && y(peak) < y(minimum))
  }
})

// Independent reference: assign every frame to its pixel, then search each pixel directly.
function reference(values: number[], width: number) {
  const last = values.length - 1
  const bins = Array.from({ length: width }, (): number[] => [])
  for (let i = 0; i <= last; i++) bins[Math.min(width - 1, Math.floor((i * width) / last))].push(i)
  const keep = new Set([0, last])
  for (const bin of bins) {
    if (!bin.length) continue
    const data = bin.map((i) => values[i])
    keep.add(bin[data.indexOf(Math.min(...data))])
    keep.add(bin[data.indexOf(Math.max(...data))])
  }
  return {
    minimum: Math.min(...values),
    peak: Math.max(...values),
    indices: [...keep].sort((a, b) => a - b),
  }
}

test('live appends and resizes match a fresh scan of all three signals for each pixel', () => {
  const frames: Frame[] = []
  for (const length of [8, 9, 65, 511, 512, 513, 2049, 8193]) {
    for (let i = frames.length; i < length; i++) {
      frames.push(frame(((i * 47) % 97) - 50, (i * 11) % 71, (i * 7) % 13))
    }
    for (const width of [17, 3, 165]) {
      const result = traces(frames, width)
      assert.deepEqual(
        result.altitude,
        reference(
          frames.map((f) => f.position.y),
          width,
        ),
      )
      assert.deepEqual(
        result.speed,
        reference(
          frames.map((f) => f.speed),
          width,
        ),
      )
      assert.deepEqual(
        result.g,
        reference(
          frames.map((f) => f.g),
          width,
        ),
      )
    }
  }
})
