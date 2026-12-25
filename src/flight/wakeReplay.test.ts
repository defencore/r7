import assert from 'node:assert/strict'
import { test } from 'node:test'
import { motors, rockets } from '../data/examples.ts'
import { CURRENT_PHYSICS, type PhysicsVersion } from '../physics/index.ts'
import { finLoads } from '../physics/loads.ts'
import { splitControls } from '../physics/routing.ts'
import { defaultView } from '../scene/camera.ts'
import type { Config } from '../types.ts'
import { resume, sessionData } from './cache.ts'
import { defaults, preset } from './models.ts'
import { createRecording, Recorder } from './recorder.ts'

function replay(version: PhysicsVersion) {
  const rocket = rockets.find((r) => r.name === 'Nimbus XL')!
  const [tail, trim] = rocket.fins
  const config: Config = {
    ...defaults(),
    ...preset(rocket, motors),
    ...splitControls(tail, trim),
    launcher: 'air',
    airSpeed: 35,
    elevation: 90,
    windSpeed: 0,
    control: 'manual',
    finLimit: 30,
    servo: { model: 'instant', speed: 180, delayMs: 0 },
  }
  const rec = new Recorder(config)
  rec.run = createRecording(config, [], version)
  rec.input.yaw = 0.3
  rec.input.roll = 1
  rec.toggle()
  rec.tick(0.1)
  rec.release()
  rec.tick(0.1)

  const saved = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
  const restored = resume(saved, { rockets, motors })!.rec
  assert.equal(restored.run.physicsVersion, version)
  assert.deepEqual(restored.run.frames, rec.run.frames)
  return { restored, config, tail }
}

test('v17 replays keep independent fin flow when the upstream set stalls', () => {
  const { restored, config, tail } = replay(17)
  assert.ok(restored.run.frames.every((f) => f.wake === undefined))
  const fins = finLoads(config, restored.run.frames[1])
  assert.ok(fins.slice(tail.count).every((f) => f.stalled))
  assert.ok(Math.abs(fins[0].normal + 1.3973018346359185) < 1e-10)
  assert.ok(Math.abs(restored.frame.bank - 15.12419543944005) < 1e-10)
  restored.reset()
  assert.equal(restored.run.physicsVersion, CURRENT_PHYSICS)
  assert.equal(restored.saved[0].physicsVersion, 17)
})

test('v18 reconstructs wake readings and hinge loads from recorded inputs', () => {
  const { restored, config, tail } = replay(18)
  const first = restored.run.frames[1]
  const fins = finLoads(config, first)
  assert.equal(Object.keys(first.wake!).length, tail.count)
  assert.ok(fins.slice(tail.count).every((fin) => fin.stalled))
  assert.ok(fins[0].hingeMoment)
  assert.ok(Math.abs(restored.frame.bank - 8.37960485418187) < 1e-9)
  assert.ok(Math.abs(restored.frame.speed - 46.863773698548094) < 1e-9)
  assert.ok(
    Math.abs(fins[0].normal) < Math.abs(finLoads(config, replay(17).restored.run.frames[1])[0].normal),
  )
  restored.reset()
  assert.equal(restored.run.physicsVersion, CURRENT_PHYSICS)
  assert.equal(restored.saved[0].physicsVersion, 18)
})
