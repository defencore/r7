import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { initialFrame } from '../physics/index.ts'
import { gravity } from '../physics/airframe.ts'
import { bodyAxes, add, scale } from '../physics/vector.ts'
import { flexHistory } from './flex.ts'

const start = initialFrame({ ...defaults(), launcher: 'air', elevation: 0 })
const { pitchAxis } = bodyAxes(start.direction, 0, 0, start.referenceRight)
function series(sign = 1) {
  return Array.from({ length: 501 }, (_, i) => ({
    ...start,
    time: i / 100,
    air: { ...start.air!, dynamicPressure: i < 150 ? 14 : 0 },
    acceleration: add(gravity, scale(pitchAxis, i < 60 ? sign : 0)),
  }))
}
test('the illustrated modes respond to recorded motion, then ring down', () => {
  const frames = series()
  const copy = structuredClone(frames)
  const history = flexHistory(frames)
  assert.deepEqual(frames, copy)
  assert.deepEqual(flexHistory(frames), history)
  assert.ok(history.every(({ bend, flutter }) => Math.abs(bend) <= 1 && Math.abs(flutter) <= 1))
  assert.ok(history[32].bend > 0)
  assert.ok(Math.abs(history[60].bend) > 0.05)
  assert.ok(history.slice(0, 150).some((s) => Math.abs(s.flutter) > 0.2))
  assert.ok(Math.abs(history.at(-1)!.bend) < 1e-6)
  assert.ok(Math.abs(history.at(-1)!.flutter) < 1e-6)
  assert.equal(flexHistory(series(-1))[32].bend, -history[32].bend)
})
test('constrained samples and zero input give a straight, stationary reference', () => {
  const idle = series(0).map((f) => ({ ...f, air: undefined }))
  for (const frames of [idle, series().map((f) => ({ ...f, onGuide: true }))]) {
    assert.ok(flexHistory(frames).every(({ bend, flutter }) => bend === 0 && flutter === 0))
  }
  assert.deepEqual(flexHistory([]), [])
})
