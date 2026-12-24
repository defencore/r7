import assert from 'node:assert/strict'
import { test } from 'node:test'
import { initialFrame } from '../physics/index.ts'
import { loads } from '../physics/loads.ts'
import { componentPeaks } from './componentPeaks.ts'
import { defaults } from './models.ts'

test('component peaks preserve support, first ties, duplicate names and CSV order', () => {
  const config = defaults()
  const part = config.rocket.parts[0]
  config.rocket = {
    ...config.rocket,
    parts: [
      { ...part, id: 'a', mass: 0.01 },
      { ...part, id: 'b', mass: 0.02 },
    ],
  }
  const start = initialFrame(config)
  const frames = [start, { ...start, time: 0.01 }]
  const peaks = componentPeaks(config, frames)
  assert.deepEqual(
    peaks,
    loads(config, start).map(({ force }) => ({ force, time: 0 })),
  )
  assert.equal(peaks.length, 3)
  assert.ok(peaks[0].force > 0)
  assert.equal(peaks[1].force, 2 * peaks[0].force)
  assert.strictEqual(componentPeaks(config, frames), peaks)

  // Only the final entry changes, leaving the two component rows untouched.
  frames.push({ ...start, time: 0.02, loadMass: start.loadMass + 0.01 })
  const extended = componentPeaks(config, frames)
  assert.deepEqual(extended.slice(0, 2), peaks.slice(0, 2))
  assert.equal(extended[2].time, 0.02)
  assert.ok(extended[2].force > peaks[2].force)
  assert.equal(peaks[2].time, 0)
  assert.deepEqual(extended, componentPeaks(config, [...frames]))
})

test('an unsupported initial sample has no component or motor peak', () => {
  const config = defaults()
  config.launcher = 'air'
  const peaks = componentPeaks(config, [initialFrame(config)])
  assert.equal(peaks.length, config.rocket.parts.length + 1)
  assert.ok(peaks.every(({ force, time }) => force === 0 && time === 0))
})
