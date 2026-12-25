import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rockets } from '../data/examples.ts'
import { defaults } from '../flight/models.ts'
import { finKey } from '../physics/fins.ts'
import { initialFrame } from '../physics/index.ts'
import { add, bodyAxes, scale } from '../physics/vector.ts'
import { windVector } from '../physics/wind.ts'
import { positionFins } from '../vehicle/finPositions.ts'
import { FlowChannel, height, width } from './flowDemo.ts'
import { flowAngle, flowProfile } from './flowProfile.ts'

const config = { ...defaults(), launcher: 'air' as const, control: 'manual' as const, windSpeed: 0 }
const frame = initialFrame(config)
const { rocket } = config
const [tail] = rocket.fins

test('flow view projects wind-relative motion in the banked pitch plane, with an axial fallback', () => {
  const windy = { ...config, windSpeed: 4, windGust: 3, windSpeedAt1km: 10 }
  const sample = { ...frame, time: 3, bank: 65, onPad: false, onGuide: false }
  const wind = windVector(windy, sample.position, sample.time, 19)
  const { pitchAxis, yawAxis } = bodyAxes(
    sample.direction,
    windy.azimuth,
    sample.bank,
    sample.referenceRight,
  )
  const velocity = add(wind, add(scale(sample.direction, 5), add(scale(pitchAxis, -5), yawAxis)))
  const angle = flowAngle(windy, { ...sample, velocity }, 19)
  assert.ok(angle !== null && Math.abs(angle + Math.PI / 4) < 1e-10)
  assert.equal(flowAngle(windy, { ...sample, velocity: wind }, 19), null)
  assert.equal(flowAngle(windy, { ...sample, velocity, onGuide: true }, 19), null)
  assert.equal(flowAngle(windy, { ...sample, velocity, onPad: true }, 19), null)
})

test('side projection tracks row shifts, hinge travel and detached blades without changing the recording', () => {
  const original = structuredClone({ config, frame })
  const mask = flowProfile(config, frame, 0)
  const shifted = positionFins(rocket, { [tail.id]: -120 })
  assert.notDeepEqual(flowProfile({ ...config, rocket: shifted.rocket }, frame, 0), mask)
  const deflections = { [finKey(tail.id, 1)]: 1 }
  // At exactly zero incidence this particular hinge shortens the projected
  // chord by less than a cell and does not cross any cell centers.
  const tilted = flowProfile(config, frame, 0.1)
  assert.notDeepEqual(flowProfile(config, { ...frame, deflections }, 0.1), tilted)
  const lost = { detached: true, stalled: false, efficiency: 0 }
  const finFlow = { [finKey(tail.id, 1)]: lost }
  const damaged = flowProfile(config, { ...frame, finFlow }, 0.1)
  assert.notDeepEqual(damaged, tilted)
  assert.deepEqual(flowProfile(config, { ...frame, finFlow, deflections }, 0.1), damaged)
  assert.deepEqual(flowProfile(config, frame, 0), mask)
  assert.deepEqual({ config, frame }, original)
})

test('silhouettes, including thin broadside profiles, stay inside the open grid', () => {
  for (const design of [...rockets, { ...rocket, diameter: 0.001, fins: [], noseLength: 0 }]) {
    for (const degrees of [0, 12, -60, 90, 145, 180]) {
      const mask = flowProfile({ ...config, rocket: design }, frame, (degrees * Math.PI) / 180)
      assert.equal(mask.length, width * height)
      assert.ok(mask.includes(1))
      for (let i = 0; i < mask.length; i++) {
        if (mask[i])
          assert.ok(i % width > 1 && i % width < width - 2 && i >= width && i < width * (height - 1))
      }
    }
  }
})

test('the flow channel uses the supplied obstacle and resolves relative pressure and a downstream wake', () => {
  const mask = flowProfile(config, frame, 0)
  const flow = new FlowChannel(mask)
  const empty = new FlowChannel(new Uint8Array(width * height))
  assert.throws(() => new FlowChannel(new Uint8Array(1)), RangeError)
  for (let n = 0; n < 720; n++) {
    flow.step()
    empty.step()
  }
  assert.deepEqual(flow.solid, mask)
  assert.ok(Math.max(...flow.pressure) > 0.0001)
  assert.ok(Math.min(...flow.pressure) < -0.0001)
  assert.ok(empty.pressure.every((value) => Math.abs(value) < 1e-5))
  const tailX = mask.reduce((last, value, i) => (value ? Math.max(i % width, last) : last), 0)
  let wake = false
  for (let i = 0; i < mask.length; i++) {
    assert.ok(Number.isFinite(flow.pressure[i]) && Number.isFinite(flow.speed(i)))
    if (mask[i]) assert.equal(flow.speed(i), 0)
    if (i % width > tailX && flow.speed(i) < 0.5) wake = true
  }
  assert.ok(wake)
})
