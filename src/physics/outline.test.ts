import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaults, selectRocket } from '../flight/models.ts'
import { createRecording } from '../flight/recorder.ts'
import type { Config, Fins } from '../types.ts'
import { airframe } from './airframe.ts'
import { groundClearance } from './ground.ts'
import { initialFrame } from './index.ts'
import { hingePercent, hingePosition } from './outline.ts'

const base: Config = { ...defaults(), control: 'manual', elevation: 0 }
const [tail, trim] = base.rocket.fins

test('hinge positions use the full outline and old flights retain their original origin', () => {
  const swept: Fins = {
    ...tail,
    points: [
      [0, 0],
      [-0.05, 0.1],
      [0.15, 0.1],
      [0.1, 0],
    ],
  }
  assert.equal(hingePercent(swept), 47)
  assert.equal(hingePercent(swept, { [swept.id]: NaN }), 47)
  assert.equal(hingePosition(swept, -1), -0.05)
  assert.ok(Math.abs(hingePosition(swept, 101) - 0.15) < 1e-12)
  assert.equal(hingePosition(swept, 25), 0)
  const config = { ...base, rocket: { ...base.rocket, fins: [swept] } }
  const old = createRecording(config, [], 15, 1)
  const current = createRecording(config, [])
  assert.equal(airframe(old.config).hinges[0].pivot, 0.15 * 0.47)
  assert.equal(airframe(current.config).hinges[0].pivot, hingePosition(swept, 47))
})

test('per-row pivots are isolated across flights, model changes and deflected ground outlines', () => {
  const rocket = { ...base.rocket, fins: [tail, { ...trim, name: tail.name }] }
  const front = { ...base, rocket, hingePercent: { [tail.id]: 0, [trim.id]: 70 } }
  const rear = { ...front, hingePercent: { ...front.hingePercent, [tail.id]: 100 } }
  const row = airframe(front).hinges
  assert.equal(row[0].pivot, 0)
  assert.equal(row[tail.count].pivot, hingePosition(trim, 70))
  assert.equal(airframe(rear).hinges[0].pivot, hingePosition(tail, 100))
  assert.equal(airframe(front).hinges, row)
  const neutral = { ...initialFrame(front), bank: 30 }
  const turned = { ...neutral, roll: 1 }
  assert.equal(groundClearance(front, neutral), groundClearance(rear, neutral))
  assert.ok(groundClearance(front, turned) < groundClearance(rear, turned))
  const other = { ...rocket, id: 'other' }
  const catalog = { rockets: [rocket, other], motors: [base.motor] }
  assert.deepEqual(selectRocket(front, rocket, catalog).hingePercent, front.hingePercent)
  assert.equal(selectRocket(front, other, catalog).hingePercent, undefined)
})
