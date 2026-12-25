import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resume, sessionData } from '../flight/cache.ts'
import { availableSetup, defaults, selectRocket } from '../flight/models.ts'
import { Recorder } from '../flight/recorder.ts'
import { defaultView } from '../scene/camera.ts'
import { appendImports, examples, persistRemoval, readCatalog, withoutImports } from './catalog.ts'

const first = { ...examples.rockets[1], id: 'first' }
const second = { ...first, id: 'second', dryMass: first.dryMass + 0.01 }
const motor = { ...examples.motors[1], id: 'custom-motor' }
const catalog = {
  rockets: [...examples.rockets, first, second],
  motors: [...examples.motors, motor],
}
const config = { ...defaults(), rocket: first, motor, windSpeed: 7 }

test('old imports get labels and removing an earlier copy does not renumber a later one', () => {
  const old = appendImports(examples, { rockets: [first, second], motors: [] })
  const remaining = withoutImports(old, 'rockets', first.id)
  const updated = appendImports(remaining, { rockets: [first], motors: [] })
  assert.deepEqual(
    updated.rockets.slice(-2).map((item) => item.importNumber),
    [2, 3],
  )
})

test('a failed flight save restores the existing browser library', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const user = JSON.stringify({ rockets: [first, second], motors: [motor] })
  let stored = user
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => stored,
      setItem: (_key: string, value: string) => {
        stored = value
      },
    },
  })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })
  const next = withoutImports(readCatalog(), 'rockets')
  assert.equal(
    persistRemoval(next, () => false),
    false,
  )
  assert.equal(stored, user)
  assert.equal(
    persistRemoval(next, () => true),
    true,
  )
  assert.deepEqual(readCatalog(), next)
})

test('remove one revision by ID and protect the bundled model with the same name', () => {
  const kept = withoutImports(catalog, 'rockets', second.id)
  assert.deepEqual(kept.rockets, [...examples.rockets, first])
  assert.equal(kept.motors, catalog.motors)
  assert.equal(availableSetup(config, kept), config)
  assert.deepEqual(withoutImports(kept, 'rockets', examples.rockets[1].id), kept)
  assert.equal(catalog.rockets.at(-1), second)
})

test('clearing each tab independently replaces only unavailable setup parts', () => {
  const noMotors = withoutImports(catalog, 'motors')
  assert.deepEqual(noMotors.motors, examples.motors)
  assert.equal(noMotors.rockets, catalog.rockets)
  const replacement = availableSetup(config, noMotors)
  assert.equal(replacement.rocket, first)
  assert.equal(replacement.motor, examples.motors[1])
  const cleared = withoutImports(noMotors, 'rockets')
  assert.deepEqual(cleared, examples)
  const setup = availableSetup(replacement, cleared)
  assert.equal(setup.rocket, examples.rockets[0])
  assert.equal(setup.motor, examples.motors[0])
  assert.deepEqual(setup.finIds, defaults().finIds)
  assert.equal(setup.windSpeed, 7)
})

test('an embedded motor stays with its rocket through selection, cleanup and replay', () => {
  const embeddedMotor = { ...motor, id: 'embedded' }
  const rocket = { ...first, embeddedMotor }
  const library = { ...catalog, rockets: [...examples.rockets, rocket] }
  const setup = selectRocket(defaults(), rocket, library)
  assert.equal(setup.motor, embeddedMotor)
  assert.equal(availableSetup(setup, library), setup)
  const noMotors = withoutImports(library, 'motors')
  assert.equal(availableSetup({ ...setup, motor }, noMotors).motor, embeddedMotor)
  const rec = new Recorder(setup)
  rec.toggle()
  rec.tick(0.25)
  assert.equal(sessionData(rec, defaultView, library).archived, undefined)
  const saved = sessionData(rec, defaultView, examples)
  assert.deepEqual(saved.archived, { rockets: [rocket], motors: [] })
  const restored = resume(JSON.parse(JSON.stringify(saved)), examples)!.rec
  assert.equal(restored.run.config.rocket.embeddedMotor, restored.run.config.motor)
  assert.deepEqual(restored.run.frames, rec.run.frames)
})

test('clearing imports preserves current and previous flights across reloads without restoring library rows', () => {
  const rec = new Recorder(config)
  rec.toggle()
  rec.tick(0.35)
  rec.reset({ ...config, rocket: second })
  rec.toggle()
  rec.tick(0.5)
  rec.seek(0.12)
  assert.equal(sessionData(rec, defaultView, catalog).archived, undefined)
  const saved = sessionData(rec, defaultView, examples)
  assert.deepEqual(
    saved.archived?.rockets.map((r) => r.id),
    [second.id, first.id],
  )
  assert.deepEqual(saved.archived?.motors, [motor])
  const restored = resume(JSON.parse(JSON.stringify(saved)), examples)!.rec
  assert.equal(restored.index, rec.index)
  assert.deepEqual(restored.run.frames, rec.run.frames)
  assert.deepEqual(restored.saved[0].frames, rec.saved[0].frames)
  assert.equal(restored.run.config.rocket.id, second.id)
  assert.equal(restored.saved[0].config.rocket.id, first.id)
  assert.equal(restored.run.config.motor, restored.saved[0].config.motor)
  assert.ok(!examples.rockets.some((r) => r.id === first.id))
  restored.reset(availableSetup(restored.run.config, examples))
  const reloaded = resume(
    JSON.parse(JSON.stringify(sessionData(restored, defaultView, examples))),
    examples,
  )!.rec
  assert.equal(reloaded.run.config.rocket, examples.rockets[0])
  assert.equal(reloaded.saved.length, 2)
  assert.equal(sessionData(reloaded, defaultView, examples, 0).archived, undefined)
})
