import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Config, Fins } from '../types.ts'
import { defaults } from '../flight/models.ts'
import { emptyInput, Recorder } from '../flight/recorder.ts'
import { resume, sessionData } from '../flight/cache.ts'
import { defaultView } from '../scene/camera.ts'
import { airframe, activeFlaps } from './airframe.ts'
import { CURRENT_PHYSICS, DT, initialFrame, step } from './index.ts'
import { steer, surfaceResponse } from './controls.ts'
import { finLoads, loads } from './loads.ts'
import { norm, sub, add, bodyAxes, dot } from './vector.ts'

const idle = emptyInput()
const right = { ...idle, yaw: 1 }
function setup(): Config {
  const c = defaults()
  const [front, rear] = c.rocket.fins
  const fins: Fins[] = [
    {
      ...front,
      offset: 0.55,
      count: 4,
      points: [
        [0, 0],
        [0.05, 0.04],
        [0.15, 0.04],
        [0.12, 0],
      ],
    },
    {
      ...rear,
      offset: 0.6703,
      count: 4,
      points: [
        [0, 0],
        [0.03, 0.04],
        [0.05, 0.04],
        [0.025, 0],
      ],
    },
  ]
  return {
    ...c,
    rocket: { ...c.rocket, fins },
    launcher: 'air',
    airSpeed: 35,
    airAltitude: 250,
    windSpeed: 0,
    recovery: 'off',
    elevation: 90,
    control: 'manual',
    finIds: [rear.id],
    servo: { ...c.servo, model: 'instant' },
  }
}

test('only aligned adjacent panels with a single movable trailing edge are paired', () => {
  const cfg = setup()
  const [front, rear] = cfg.rocket.fins
  function matches(fins: Fins[], ids = cfg.finIds) {
    const geometry = airframe({ ...cfg, rocket: { ...cfg.rocket, fins }, finIds: ids })
    return activeFlaps(geometry, CURRENT_PHYSICS)?.length ?? 0
  }
  assert.equal(matches([front, rear]), 1)
  assert.equal(
    matches([{ ...rear, rotation: Math.PI / 2, points: [...rear.points].reverse() }, front]),
    1,
  )
  assert.equal(matches([front, rear], [front.id, rear.id]), 0)
  assert.equal(matches([front, rear], [front.id]), 0)
  assert.equal(matches([front, rear], []), 0)
  assert.equal(matches([front, { ...rear, count: 3 }]), 0)
  assert.equal(matches([front, { ...rear, rotation: Math.PI / 4 }]), 0)
  assert.equal(matches([front, { ...rear, offset: 0.68 }]), 0)
  assert.equal(
    matches([
      front,
      {
        ...rear,
        points: [
          [0, 0],
          [0.01, 0.04],
          [0.05, 0.04],
          [0.025, 0],
        ],
      },
    ]),
    0,
  )
  assert.equal(matches([front, rear, { ...rear, id: 'duplicate' }]), 0)
  assert.equal(activeFlaps(airframe(cfg), 11), undefined)
})

test('the fixed panel carries part of the turn while only the trailing edge moves', () => {
  const cfg = setup()
  const [front, rear] = cfg.rocket.fins
  const start = initialFrame(cfg)
  const f = step(cfg, start, right)
  const separate = { ...cfg, trailingEdge: false }
  const alone = step(separate, start, right)
  const both = { ...cfg, finIds: [front.id, rear.id] }
  const all = step(both, initialFrame(both), right)
  const panels = f.steeringBySet!
  assert.ok(norm(f.steeringForce!) > norm(alone.steeringForce!))
  assert.ok(norm(f.steeringForce!) < norm(all.steeringForce!))
  assert.ok(f.rotation!.rate.yaw > alone.rotation!.rate.yaw)
  assert.ok(norm(sub(add(panels.get(front.id)!, panels.get(rear.id)!), f.steeringForce!)) < 1e-9)
  assert.ok(
    finLoads(cfg, f)
      .filter((h) => h.id === front.id)
      .every((h) => !h.active && h.angle === 0),
  )
  assert.equal(finLoads(cfg, f).find((h) => h.id === rear.id)!.angle, cfg.finLimit)
  const attachment = loads(cfg, f).find((p) => p.id === front.id)!
  const without = loads(cfg, { ...f, steeringBySet: new Map([[rear.id, f.steeringForce!]]) }).find(
    (p) => p.id === front.id,
  )!
  assert.notEqual(attachment.force, without.force)
  assert.deepEqual(step(cfg, start, idle), step(separate, start, idle))
  assert.deepEqual(all, step({ ...both, trailingEdge: false }, initialFrame(both), right))
  // Without an active flap, v12 replays must still match v11 exactly.
  const legacy = (config: Config, version: 11 | 12, input = right) =>
    step(config, initialFrame(config, version), input, version)
  assert.deepEqual(legacy(separate, 12), legacy(cfg, 11))
  assert.deepEqual(legacy(cfg, 12, idle), legacy(cfg, 11, idle))
  assert.deepEqual(legacy(both, 12), legacy(both, 11))
})

test('the trailing edge and its fixed panel apply forces at their own centroids', () => {
  const cfg = setup()
  const start = initialFrame(cfg)
  const geometry = airframe(cfg)
  const command = steer(cfg, start, right, start.velocity, 1.2, geometry, start.mass, DT, false, true)
  const result = surfaceResponse(
    cfg,
    start,
    command,
    start.velocity,
    geometry,
    undefined,
    start.rotation!,
    start.mass,
    DT,
    true,
    activeFlaps(geometry, CURRENT_PHYSICS),
    true,
    true,
  )
  const { yawAxis } = bodyAxes(start.direction, cfg.azimuth, start.bank, start.referenceRight)
  let yaw = 0
  for (const station of geometry.stations) {
    const force = result.steeringBySet!.get(station.fin.id)!
    assert.ok(dot(force, yawAxis) < 0)
    yaw += (start.rotation!.center - station.offset) * dot(force, yawAxis)
  }
  assert.ok(yaw > 0)
  assert.ok(Math.abs(result.couple!.yaw - yaw) < 1e-9)
})

test('opposite inputs bend the recorded path in opposite directions before any damage', () => {
  const cfg = setup()
  const fly = (yaw: number, pitch: number) => {
    const rec = new Recorder(cfg)
    rec.toggle()
    Object.assign(rec.input, { pitch, yaw })
    rec.tick(0.3)
    assert.ok(!rec.run.events.some((e) => e.label.endsWith(' detached')))
    return rec
  }
  const neutral = fly(0, 0).frame
  for (const axis of ['x', 'z'] as const) {
    const yaw = axis === 'z' ? 1 : 0
    const positive = fly(yaw, 1 - yaw)
    const negative = fly(-yaw, yaw - 1)
    const a = positive.frame.position[axis] - neutral.position[axis]
    const b = negative.frame.position[axis] - neutral.position[axis]
    assert.ok(a > 0.01 && b < -0.01)
    assert.ok(Math.abs(a + b) < 1e-9)
    const saved = JSON.parse(JSON.stringify(sessionData(positive, defaultView)))
    const restored = resume(saved, { rockets: [cfg.rocket], motors: [cfg.motor] })!.rec
    assert.deepEqual(restored.run.frames, positive.run.frames)
    // Reference displacements from the older solvers for the same recording.
    // Their direct steering force turned the path separately from the nose.
    for (const [version, expected] of [
      [11, 0.1406486194],
      [12, 0.3134904371],
      [13, 0.4289493226],
    ]) {
      saved.current.version = version
      const previous = resume(saved, { rockets: [cfg.rocket], motors: [cfg.motor] })!.rec
      assert.ok(Math.abs(previous.frame.position[axis] - expected) < 1e-8)
    }
  }
})

test('a detached yaw pair stops loading its fixed panel on the next interval', () => {
  const cfg = { ...setup(), airSpeed: 500 }
  let frame = initialFrame(cfg)
  for (let i = 0; i < 10; i++) {
    frame = step(cfg, frame, right)
    if (frame.events.some((e) => e.endsWith(' detached'))) break
  }
  assert.equal(frame.events.filter((e) => e.endsWith(' detached')).length, 2)
  assert.ok(norm(frame.steeringBySet!.get(cfg.rocket.fins[0].id)!) > 0)
  const after = step(cfg, frame, right)
  assert.equal(norm(after.steeringForce!), 0)
  assert.equal(after.maxFinLoad, 0)
  assert.deepEqual(after.velocity, step(cfg, frame, idle).velocity)
  assert.ok(norm(step(cfg, frame, { ...idle, pitch: 0.25 }).steeringForce!) > 0)
})
