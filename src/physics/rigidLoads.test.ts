import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import type { Config, Fins, Frame } from '../types.ts'
import { airframe, G, gravity } from './airframe.ts'
import { finKey } from './fins.ts'
import { DT, initialFrame, loads } from './index.ts'
import { massProperties3D } from './inertia.ts'
import { attachmentMotion } from './rigidLoads.ts'
import { atRest } from './rotation.ts'
import { add, norm, scale, sub } from './vector.ts'

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`)
}

// A two-point body with its center one metre from each end. The raw dry
// masses are deliberately ten times the specified total.
function pair(): Config {
  const c = defaults()
  return {
    ...c,
    launcher: 'air',
    airSpeed: 0,
    windSpeed: 0,
    elevation: 0,
    azimuth: 90,
    control: 'off',
    motor: { ...c.motor, mass: 0, propellant: 0 },
    rocket: {
      ...c.rocket,
      length: 2,
      diameter: 0.2,
      dryMass: 2,
      fins: [],
      parts: [
        { id: 'front', name: 'Front', type: 'masscomponent', offset: 0, length: 0, mass: 10 },
        { id: 'rear', name: 'Rear', type: 'masscomponent', offset: 2, length: 0, mass: 10 },
      ],
    },
  }
}

test('pitch and yaw acceleration add at the front, cancel at the rear and scale to the dry mass', () => {
  const config = pair()
  const f = initialFrame(config)
  f.time = DT
  f.acceleration = add(gravity, { x: 0, y: -3, z: 2 })
  f.g = Math.hypot(3, 2) / G
  f.rotation!.acceleration = { pitch: 3, yaw: 2, roll: 0 }
  // Reversal through zero at the midpoint leaves no centripetal term.
  f.rotation!.rate = { pitch: (3 * DT) / 2, yaw: DT, roll: 0 }
  const [front, rear] = loads(config, f)
  near(front.g, 2 * f.g)
  near(front.force, 2 * G * f.g)
  near(rear.g, 0)
  near(rear.force, 0)
  const legacy = {
    ...initialFrame(config, 13),
    time: f.time,
    acceleration: f.acceleration,
    rotation: f.rotation,
    g: f.g,
  }
  for (const part of loads(config, legacy).slice(0, 2)) {
    near(part.g, f.g)
    near(part.force, 10 * f.g * G)
  }
})

test('a rotating free body has zero translational g yet equal opposite end loads', () => {
  const config = pair()
  const frame = initialFrame(config)
  frame.rotation!.rate.pitch = 2
  near(frame.g, 0)
  for (const part of loads(config, frame).slice(0, 2)) {
    near(part.g, 4 / G)
    near(part.force, 4)
  }
})

test('roll loads reflect the surviving assembly centroid only after the separation interval', () => {
  const config = pair()
  const fins: Fins = {
    id: 'pair',
    name: 'Pair',
    count: 2,
    freeform: true,
    rotation: 0,
    offset: 0.9,
    points: [
      [0, 0],
      [0, 0.2],
      [0.2, 0.2],
      [0.2, 0],
    ],
  }
  config.rocket.fins = [fins]
  config.rocket.parts = [
    { id: 'body', name: 'Body', type: 'bodytube', offset: 0, length: 2, mass: 1 },
    { id: 'pair', name: 'Pair', type: 'freeformfinset', offset: 0.9, length: 0.2, mass: 1 },
  ]
  const f = initialFrame(config)
  f.time = DT
  f.rotation!.rate.roll = 3
  f.finFlow = { [finKey(fins.id, 2)]: { detached: true, stalled: false, efficiency: 1, detachedAt: DT } }
  near(loads(config, f)[1].force, 0)
  const next: Frame = {
    ...f,
    time: 2 * DT,
    loadMass: 1.5,
    rotation: atRest(massProperties3D(config, 1.5, f.finFlow)),
  }
  next.rotation!.rate.roll = 3
  const [body, blade] = loads(config, next)
  // A 0.5 kg blade at 0.2 m shifts the 1.5 kg assembly's axis by 1/15 m.
  near(body.g, 0.6 / G)
  near(blade.g, 1.2 / G)
  near(body.force, 0.6)
  near(blade.force, 0.6)
})

test('a short final interval samples the motor centroid at its physical midpoint', () => {
  const c = pair()
  c.rocket.motorMountEnd = 2.4
  c.motor = {
    ...c.motor,
    length: 0.4,
    mass: 1,
    curve: [
      [0, 0],
      [DT, 0],
    ],
    cgSamples: [0.1, 0.3],
  }
  const f = initialFrame(c)
  f.time = DT
  f.contactTime = 0.004
  f.rotation = atRest(massProperties3D(c, 3, undefined, 0.002))
  f.rotation.rate.yaw = 2
  // Motor center at 2.14 m, total center at 1.38 m, both from the nose.
  near(f.rotation.center, 1.38)
  const motor = loads(c, f).at(-1)!
  near(motor.g, (4 * 0.76) / G)
  near(motor.force, 4 * 0.76)
})

test('rotation redistributes the local acceleration without adding a net force to the body', () => {
  const c = defaults()
  const [first, ...rest] = c.rocket.fins
  c.rocket = {
    ...c.rocket,
    dryMass: 0.8 * c.rocket.dryMass,
    fins: [{ ...first, count: 1, rotation: 0.45 }, ...rest],
  }
  const f = initialFrame(c)
  f.time = DT
  f.bank = 41
  f.rotation!.rate = { pitch: 0.5, yaw: -0.6, roll: 4 }
  f.rotation!.acceleration = { pitch: 6, yaw: -7, roll: 15 }
  const specific = { x: 2, y: 3, z: -1 }
  const motion = attachmentMotion(c, f, c.rocket, airframe(c), specific)
  let force = scale(motion.motorSpecific, c.motor.mass)
  for (const part of c.rocket.parts) {
    const index = c.rocket.fins.findIndex((fin) => fin.id === part.id)
    const local = motion.partSpecific(part, index)
    force = add(force, scale(local, motion.massScale * part.mass))
  }
  near(norm(sub(force, scale(specific, f.loadMass))), 0)
})
