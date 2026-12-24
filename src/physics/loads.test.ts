import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import type { Config, Input } from '../types.ts'
import { airframe } from './airframe.ts'
import { DT, initialFrame, loads, step } from './index.ts'
import { loadFactors } from './loads.ts'
import { add, dot, norm, scale, sub } from './vector.ts'

const g0 = 9.80665
const idle: Input = { pitch: 0, yaw: 0, roll: 0, power: 1, main: false, drogue: false }

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`)
}

test('accelerometer resolves signed axial and unsigned transverse g after removing gravity', () => {
  const axis = { x: 1, y: 0, z: 0 }
  const reading = loadFactors({ x: -3 * g0, y: -g0, z: 4 * g0 }, axis)
  near(reading.axialG, -3)
  near(reading.lateralG, 4)
  near(reading.g, 5)
})

test('a tilted pad supports one g before and during weak ignition', () => {
  const config = defaults()
  config.elevation = 30
  config.motor = {
    ...config.motor,
    curve: [
      [0, 0],
      [1, 1],
    ],
  }
  const ready = initialFrame(config)
  const held = step(config, ready, idle)
  assert.ok(held.thrust > 0 && held.speed === 0)
  for (const frame of [ready, held]) {
    near(frame.g, 1)
    near(frame.axialG, 0.5)
    near(frame.lateralG, Math.sqrt(3) / 2)
  }
})

test('a drag-free pulse uses its integrated thrust and logarithmic mean mass, then coasts at zero g', () => {
  const config: Config = { ...defaults(), launcher: 'air', windSpeed: 0, elevation: 35 }
  config.rocket = { ...config.rocket, cd: 0 }
  config.motor = {
    ...config.motor,
    curve: [
      [0, 0],
      [DT / 2, 40],
      [DT, 0],
    ],
  }
  const start = initialFrame(config)
  const pulse = step(config, start, idle)
  const mass = config.motor.propellant / Math.log(start.mass / pulse.mass)
  near(pulse.thrust, 20)
  near(pulse.loadMass, mass)
  near(pulse.axialG, 20 / (mass * g0))
  near(pulse.g, pulse.axialG)
  near(pulse.lateralG, 0)
  const motor = loads(config, pulse).find((part) => part.id === 'motor')!
  near(motor.force, (20 * config.rocket.dryMass) / mass)
  const coast = step(config, pulse, idle)
  near(coast.g, 0)
  near(coast.axialG, 0)
  near(coast.lateralG, 0)
})

test('turning loads balance the integrated forces along the axis used for thrust', () => {
  const config: Config = { ...defaults(), launcher: 'air', airSpeed: 65, control: 'manual' }
  let prev = initialFrame(config)
  for (let i = 0; i < 10; i++) {
    const next = step(config, prev, { ...idle, yaw: 1, pitch: -0.5 })
    const mass = (prev.mass - next.mass) / Math.log(prev.mass / next.mass)
    const thrust = scale(prev.direction, next.thrust)
    const force = add(thrust, add(next.dragForce!, next.steeringForce!))
    const specific = add(scale(sub(next.velocity, prev.velocity), 1 / DT), { x: 0, y: g0, z: 0 })
    near(norm(sub(force, scale(specific, mass))), 0)
    const axial = dot(force, prev.direction)
    near(next.g, norm(force) / (mass * g0))
    near(next.axialG, axial / (mass * g0))
    near(next.lateralG, norm(sub(force, scale(prev.direction, axial))) / (mass * g0))
    assert.ok(next.lateralG > 0 && norm(sub(next.direction, prev.direction)) > 0)
    const motor = loads(config, next).find((part) => part.id === 'motor')!
    near(motor.force, norm(sub(scale(specific, mass - config.rocket.dryMass), thrust)))
    prev = next
  }
})

function unpoweredRelease() {
  const config: Config = { ...defaults(), launcher: 'air', windSpeed: 0 }
  config.motor = {
    ...config.motor,
    curve: [
      [0, 0],
      [1, 0],
    ],
  }
  return config
}

test('a main deployment preserves the partially open drogue load for the preceding interval', () => {
  const config = unpoweredRelease()
  config.recovery = 'dual'
  const prev = {
    ...initialFrame(config),
    time: 0.2,
    deployedAt: 0,
    drogue: true,
    velocity: { x: 0, y: -30, z: 0 },
    speed: 30,
  }
  const next = step(config, prev, { ...idle, main: true })
  assert.ok(next.main && !next.drogue)
  const fill = (prev.time + DT / 2) / 0.4
  const area = (1.5 * Math.PI * (config.drogue.diameter * fill) ** 2) / 4
  near(next.canopyDragArea, area)
  // Implicit drag uses the new velocity and the start-of-interval density.
  const pressure = 0.5 * 1.225 * Math.exp(-prev.position.y / 8500) * next.speed ** 2
  const acceleration = (pressure * (area + airframe(config).dragArea)) / prev.mass
  near(next.g, acceleration / g0)
  const chute = config.rocket.parts.find((part) => part.type === 'parachute')!
  const attachment = loads(config, next).find((load) => load.id === chute.id)!
  near(attachment.force, Math.abs(pressure * area - chute.mass * acceleration))
})

test('a low Cd override divides one drag budget across body and both fin sets', () => {
  const config = unpoweredRelease()
  const baseline = airframe(config)
  const cd = 0.001
  config.rocket = { ...config.rocket, cd }
  const { dragArea, partDragAreas } = airframe(config)
  near(dragArea, (cd * Math.PI * config.rocket.diameter ** 2) / 4)
  near(
    [...partDragAreas.values()].reduce((sum, area) => sum + area, 0),
    dragArea,
  )
  const frame = step(config, initialFrame(config), idle)
  const attachments = loads(config, frame)
  const drag = norm(frame.dragForce!)
  assert.ok(drag > 0 && frame.axialG < 0)
  for (const part of config.rocket.parts) {
    const share = (baseline.partDragAreas.get(part.id) ?? 0) / baseline.dragArea
    const attachment = attachments.find((load) => load.id === part.id)!
    near(attachment.force, drag * Math.abs(part.mass / frame.mass - share))
  }
})
