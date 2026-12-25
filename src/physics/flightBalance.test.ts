import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { emptyInput } from '../flight/recorder.ts'
import type { Config } from '../types.ts'
import { airframe, gravity, withFlow } from './airframe.ts'
import { remainingBody } from './airflow.ts'
import { DT, initialFrame, loads, step } from './index.ts'
import { finLoads } from './loads.ts'
import { motorProfile } from './motor.ts'
import { attachmentMotion } from './rigidLoads.ts'
import { add, bearing, bodyAxes, dot, norm, scale, sub, transportRight, unit } from './vector.ts'

function release(airSpeed: number, finLimit: number): Config {
  const cfg = defaults()
  return {
    ...cfg,
    launcher: 'air',
    airAltitude: 250,
    airSpeed,
    azimuth: 90,
    elevation: 0,
    windSpeed: 0,
    control: 'manual',
    servo: { ...cfg.servo, model: 'instant' },
    finLimit,
    recovery: 'off',
  }
}

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`)
}

test('after the tail loses its yaw pair, only the trim attachment carries the steering force', () => {
  const cfg = release(210, 20)
  const [tail, trim] = cfg.finIds
  // Isolate load partition from the time history of the overload.
  // Without the old turn cap this particular pulse can unload the pair
  // before it breaks. Failure progression is covered by the next test.
  const loss = initialFrame(cfg)
  const pair = airframe(cfg).hinges.filter((h) => h.fin.id === tail && (h.index === 1 || h.index === 3))
  loss.finFlow = Object.fromEntries(
    pair.map(({ key }) => [key, { detached: true, detachedAt: 0, stalled: false, efficiency: 0 }]),
  )
  loss.mass = remainingBody(cfg.rocket, loss.finFlow).dryMass + cfg.motor.mass
  const frame = step(cfg, loss, { ...emptyInput(), yaw: 0.5 })
  const fins = finLoads(cfg, frame)
  assert.deepEqual(
    fins.filter((fin) => fin.detached).map((fin) => [fin.id, fin.index]),
    [
      [tail, 1],
      [tail, 3],
    ],
  )
  assert.ok(!fins.some((fin) => fin.stalled))
  assert.ok(fins.filter((fin) => fin.id === tail).every((fin) => fin.normal === 0))
  assert.ok(norm(frame.steeringForce!) > 0)

  // Two of four identical tail blades remain. They contribute mass and drag
  // but have zero deflection for yaw, so the trim supplies the entire turn.
  const base = airframe(cfg)
  const dragArea = base.dragArea - base.partDragAreas.get(tail)! / 2
  const specific = sub(frame.acceleration, gravity)
  const body = remainingBody(cfg.rocket, frame.finFlow, frame.time)
  const geometry = withFlow(base, frame.finFlow!, frame.time, frame.finReference)
  const motion = attachmentMotion(cfg, frame, body, geometry, specific)
  const attachments = loads(cfg, frame)
  assert.ok(frame.crossflow)
  assert.equal(frame.crossflow.bySet.length, cfg.rocket.fins.length)
  for (const id of [tail, trim]) {
    const fraction = id === tail ? 0.5 : 1
    const mass = cfg.rocket.parts.find((part) => part.id === id)!.mass * fraction
    const drag = scale(frame.dragForce!, (base.partDragAreas.get(id)! * fraction) / dragArea)
    const index = cfg.rocket.fins.findIndex((fin) => fin.id === id)
    const passive = add(drag, frame.crossflow.bySet[index])
    const external = id === tail ? passive : add(passive, frame.steeringForce!)
    const local = motion.partSpecific(
      body.parts.find((part) => part.id === id)!,
      index,
    )
    const reaction = sub(scale(local, mass), external)
    near(attachments.find((part) => part.id === id)!.force, norm(reaction))
  }
})

test('mass, steering, crossflow and drag balance through stall, blade loss and flow recovery', () => {
  const cfg = { ...release(180, 40), windSpeed: 10, windAzimuth: 0 }
  const wind = scale(bearing(cfg.windAzimuth), cfg.windSpeed)
  const motor = motorProfile(cfg.motor)
  const { hinges } = airframe(cfg)
  const idle = emptyInput()
  const mixed = { ...idle, yaw: 0.5, roll: 0.5 }
  const events: string[] = []
  let prev = initialFrame(cfg)
  for (let i = 0; i < 12; i++) {
    const frame = step(cfg, prev, i < 6 ? mixed : idle)
    events.push(...frame.events)
    const fins = finLoads(cfg, frame)
    let removed = 0
    for (const { id, detached } of fins) {
      if (!detached) continue
      const set = cfg.rocket.fins.find((fin) => fin.id === id)!
      removed += cfg.rocket.parts.find((part) => part.id === id)!.mass / set.count
    }
    near(frame.mass, cfg.rocket.dryMass - removed + motor.massAt(frame.impulse))

    // A blade leaves at the interval boundary. Only propellant consumption
    // changes the mass used to integrate the interval that carried the load.
    const consumed = motor.massAt(prev.impulse) - motor.massAt(frame.impulse)
    const mass = consumed / Math.log1p(consumed / (prev.mass - consumed))
    near(frame.loadMass, mass)
    const specific = sub(scale(sub(frame.velocity, prev.velocity), 1 / DT), gravity)
    const steering = frame.steeringForce!
    const drag = frame.dragForce!
    assert.ok(frame.crossflow)
    near(norm(sub(frame.crossflow.bySet.reduce(add), frame.crossflow.force)), 0)
    const force = add(
      scale(prev.direction, frame.thrust),
      add(add(steering, drag), frame.crossflow.force),
    )
    near(norm(sub(scale(specific, mass), force)), 0)

    const relative = sub(prev.velocity, wind)
    const forward = unit(relative, prev.direction)
    const right = transportRight(prev.referenceRight, prev.direction, forward)
    const axes = bodyAxes(forward, cfg.azimuth, prev.bank, right)
    near(
      fins.reduce((sum, f, j) => sum + f.normal * hinges[j].sin, 0),
      dot(steering, axes.pitchAxis),
    )
    near(
      fins.reduce((sum, f, j) => sum + f.normal * hinges[j].cos, 0),
      dot(steering, axes.yawAxis),
    )
    near(norm(add(relative, scale(steering, DT / mass))), norm(relative))
    assert.ok(dot(drag, sub(frame.velocity, wind)) < 0)
    prev = frame
  }
  for (const event of [' stalled', ' detached', ' flow restored']) {
    assert.ok(
      events.some((label) => label.endsWith(event)),
      `missing event${event}`,
    )
  }
})
