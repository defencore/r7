import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { emptyInput } from '../flight/recorder.ts'
import type { Config, Frame, Vec } from '../types.ts'
import { activeFlaps, airframe } from './airframe.ts'
import { steer, surfaceResponse } from './controls.ts'
import { DT, initialFrame } from './index.ts'
import { add, bodyAxes, cross, dot, norm, scale, sub } from './vector.ts'

function sample(): Config {
  const cfg = defaults()
  return {
    ...cfg,
    control: 'manual',
    launcher: 'air',
    airSpeed: 30,
    windSpeed: 0,
    elevation: 0,
    servo: { ...cfg.servo, model: 'instant' },
  }
}

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} should be ${expected}`)
}

function response(cfg: Config, prev: Frame, air: Vec, mass = prev.mass, rigid = true, midpoint = false) {
  const geometry = airframe(cfg)
  const input = { ...emptyInput(), yaw: 0.5, pitch: -0.25 }
  const request = steer(cfg, prev, input, air, 1.2, geometry, mass, DT, false, true)
  return surfaceResponse(
    cfg,
    prev,
    request,
    air,
    geometry,
    undefined,
    prev.rotation!,
    mass,
    DT,
    true,
    activeFlaps(geometry, 13),
    true,
    rigid,
    undefined,
    midpoint,
  )
}

test('forward and aft steering forces act in opposite directions for the same nose command', () => {
  const cfg = sample()
  const start = initialFrame(cfg)
  const { pitchAxis, yawAxis } = bodyAxes(start.direction, cfg.azimuth, 0, start.referenceRight)
  const { center } = start.rotation!
  const signs = []
  for (const { fin, offset } of airframe(cfg).stations) {
    const setup = { ...cfg, finIds: [fin.id] }
    const actual = response(setup, start, start.velocity)
    const legacy = response(setup, start, start.velocity, start.mass, false)
    const moment = actual.couple!
    const yaw = dot(actual.force, yawAxis)
    const pitch = dot(actual.force, pitchAxis)
    signs.push(Math.sign(yaw))
    assert.ok(moment.yaw > 0 && moment.pitch < 0)
    near(moment.yaw, (center - offset) * yaw)
    near(moment.pitch, (center - offset) * pitch)
    near(moment.roll, 0)
    // Through v13 both sets produced translation in the same direction.
    assert.ok(dot(legacy.force, yawAxis) > 0)
  }
  assert.deepEqual(signs, [-1, 1])
})

test('equal fore and aft forces cancel in translation and still produce a moment', () => {
  const cfg = sample()
  const [tail, trim] = cfg.rocket.fins
  cfg.rocket = { ...cfg.rocket, fins: [tail, { ...tail, id: trim.id, offset: trim.offset }] }
  const start = initialFrame(cfg)
  const actual = response(cfg, start, start.velocity)
  const f = actual.steeringBySet!
  assert.ok(norm(f.get(tail.id)!) > 0)
  near(norm(add(f.get(tail.id)!, f.get(trim.id)!)), 0)
  near(norm(actual.force), 0)
  assert.deepEqual(actual.velocity, start.velocity)
  assert.ok(actual.couple!.yaw > 0 && actual.couple!.pitch < 0)
  near(actual.couple!.roll, 0)
})

test('a single blade uses the same force arm for midpoint and legacy capped turns', () => {
  const cfg = sample()
  const blade = { ...cfg.rocket.fins[0], count: 1, rotation: 0.37 }
  cfg.rocket = { ...cfg.rocket, fins: [blade] }
  cfg.finIds = [blade.id]
  const start = { ...initialFrame(cfg), bank: 31 }
  const { pitchAxis, yawAxis } = bodyAxes(start.direction, cfg.azimuth, start.bank, start.referenceRight)
  const air = add(start.velocity, scale(yawAxis, 8))
  const mass = 0.0001
  for (const midpoint of [false, true]) {
    const actual = response(cfg, start, air, mass, true, midpoint)
    const { center, offset } = start.rotation!
    const [h] = airframe(cfg).hinges
    const arm = add(
      scale(start.direction, center - h.offset),
      add(
        scale(pitchAxis, h.radius * h.cos - offset!.down),
        scale(yawAxis, -h.radius * h.sin - offset!.right),
      ),
    )
    const moment = cross(arm, actual.force)
    near(actual.couple!.pitch, -dot(moment, yawAxis))
    near(actual.couple!.yaw, dot(moment, pitchAxis))
    near(actual.couple!.roll, dot(moment, start.direction))
    near(norm(sub(actual.steeringBySet!.get(blade.id)!, actual.force)), 0)
    near(norm(sub(sub(actual.velocity, air), scale(actual.force, DT / mass))), 0)
    near(norm(actual.velocity), norm(air))
    const cosine = dot(actual.velocity, air) / norm(air) ** 2
    const legacy = Math.cos((Math.PI * DT) / 2)
    if (midpoint) {
      assert.ok(cosine < legacy)
      near(dot(actual.force, add(actual.velocity, air)), 0)
    } else near(cosine, legacy)
  }
})
