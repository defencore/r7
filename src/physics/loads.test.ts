import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { standardAir } from '../flight/atmosphere.ts'
import { Recorder } from '../flight/recorder.ts'
import { traces, traceY } from '../flight/traces.ts'
import type { Config, Input } from '../types.ts'
import { airframe, density } from './airframe.ts'
import { flightCsv } from './csv.ts'
import { DT, initialFrame, loads, step } from './index.ts'
import { loadFactors } from './loads.ts'
import { attachmentMotion } from './rigidLoads.ts'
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
    assert.ok(next.crossflow)
    const force = add(add(thrust, next.crossflow.force), add(next.dragForce!, next.steeringForce!))
    const specific = add(scale(sub(next.velocity, prev.velocity), 1 / DT), { x: 0, y: g0, z: 0 })
    near(norm(sub(force, scale(specific, mass))), 0)
    const axial = dot(force, prev.direction)
    near(next.g, norm(force) / (mass * g0))
    near(next.axialG, axial / (mass * g0))
    near(next.lateralG, norm(sub(force, scale(prev.direction, axial))) / (mass * g0))
    assert.ok(next.lateralG > 0 && norm(sub(next.direction, prev.direction)) > 0)
    const motor = loads(config, next).find((part) => part.id === 'motor')!
    const { motorSpecific } = attachmentMotion(config, next, config.rocket, airframe(config), specific)
    near(motor.g, norm(motorSpecific) / g0)
    near(motor.force, norm(sub(scale(motorSpecific, mass - config.rocket.dryMass), thrust)))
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

test('a free-fall record has no fictitious support load at release, on rewind or in CSV', async () => {
  const config = unpoweredRelease()
  config.rocket = { ...config.rocket, cd: 0 }
  config.recovery = 'off'
  config.elevation = 0
  config.airSpeed = 0
  const rec = new Recorder(config)
  rec.toggle()
  rec.tick(2)
  const { frames } = rec.run
  assert.equal(frames.length, 201)
  for (const f of frames) {
    near(f.acceleration.y, -g0)
    near(f.g, 0)
    near(f.axialG, 0)
    near(f.lateralG, 0)
    for (const part of loads(config, f)) near(part.force, 0)
  }
  near(rec.peaks.g, 0)
  near(rec.peaks.lateralG, 0)
  const { minimum, peak } = traces(frames, 60).g
  for (const signed of [false, true]) {
    const y = traceY(minimum, peak, signed)
    assert.ok(frames.every((f) => y(f.g) === (signed ? 50 : 100)))
  }
  rec.seek(0)
  assert.equal(rec.peaks.g, 0)
  assert.equal(rec.peaks.lateralG, 0)
  const [header, ...rows] = (await flightCsv(config, frames).text()).trim().split('\r\n')
  for (const field of ['specific_g', 'axial_g', 'lateral_g']) {
    const col = header.split(',').indexOf('"' + field + '"')
    assert.ok(col >= 0 && rows.every((row) => row.split(',')[col] === '0'))
  }
})

test('legacy density is exponential and the current atmosphere uses absolute elevation', () => {
  near(density(0), 1.225)
  near(density(8500), 1.225 / Math.E)
  near(density(-2000), density(-1000))
  assert.ok(density(-1000) > density(-500) && density(-500) > density(0))
  const low = unpoweredRelease()
  low.siteAltitude = -200
  low.airAltitude = 300
  const high = { ...low, siteAltitude: 90, airAltitude: 10 }
  const a = step(low, initialFrame(low), idle)
  const b = step(high, initialFrame(high), idle)
  assert.deepEqual(a.dragForce, b.dragForce)
  near(a.g, b.g)
  near(a.position.y - b.position.y, 290)
})

test('passive drop uses air-relative dynamic pressure across field level and sea level', () => {
  const config = unpoweredRelease()
  config.recovery = 'off'
  config.ground = false
  config.siteAltitude = 3
  config.airAltitude = 1
  config.airSpeed = 0
  config.windSpeed = 4
  config.windAzimuth = 90
  config.rocket = { ...config.rocket, diameter: 0.1, cd: 0.5, fins: [] }
  const referenceArea = Math.PI * 0.05 ** 2
  let prev = initialFrame(config)
  for (let i = 0; i < 200; ++i) {
    const next = step(config, prev, idle)
    const altitudeASL = 3 + prev.position.y
    const rho = standardAir(altitudeASL).density
    const { x, y, z } = next.velocity
    const q = (rho / 2) * ((x - 4) ** 2 + y ** 2 + z ** 2)
    const expectedDrag = q * 0.5 * referenceArea
    assert.equal(next.crossflow, undefined)
    near(norm(next.dragForce!), expectedDrag)
    near(next.g, expectedDrag / (g0 * prev.mass))
    assert.ok(!next.landed)
    prev = next
  }
  assert.ok(prev.position.y < -config.siteAltitude)
})

test('passive drag opposes relative motion even when a tailwind pushes in the ground direction', () => {
  const config = unpoweredRelease()
  config.recovery = 'off'
  config.elevation = 0
  config.azimuth = config.windAzimuth = 90
  config.windSpeed = 8
  config.airSpeed = 3
  const rec = new Recorder(config)
  rec.toggle()
  rec.tick(2)
  const { frames } = rec.run
  assert.ok(frames[1].dragForce!.x > 0 && frames[1].velocity.x > 0)
  for (const f of frames.slice(1)) {
    const { x, y, z } = f.velocity
    const speed = Math.hypot(x - 8, y, z)
    const drag = f.dragForce!
    near(f.speed, Math.hypot(x, y, z))
    near(f.airspeed, speed)
    const workRate = (x - 8) * drag.x + y * drag.y + z * drag.z
    assert.ok(workRate < 0)
    near(workRate, -speed * Math.hypot(drag.x, drag.y, drag.z))
    near(f.g, Math.hypot(f.axialG, f.lateralG))
  }
})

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
  const pressure = 0.5 * standardAir(config.siteAltitude + prev.position.y).density * next.speed ** 2
  near(next.canopyLoad!, pressure * area)
  assert.ok(next.crossflow)
  const dragPerArea = scale(next.velocity, -pressure / next.speed)
  const drag = scale(dragPerArea, area + airframe(config).dragArea)
  const acceleration = scale(add(drag, next.crossflow.force), 1 / prev.mass)
  near(next.g, norm(acceleration) / g0)
  const chute = config.rocket.parts.find((part) => part.type === 'parachute')!
  const attachment = loads(config, next).find((load) => load.id === chute.id)!
  const motion = attachmentMotion(config, next, config.rocket, airframe(config), acceleration)
  const local = motion.partSpecific(chute, -1)
  near(attachment.g, norm(local) / g0)
  near(attachment.force, norm(sub(scale(dragPerArea, area), scale(local, chute.mass))))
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
