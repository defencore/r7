import assert from 'node:assert/strict'
import { test } from 'node:test'
import { standardAir, staticPressurePa } from '../flight/atmosphere.ts'
import { resume, sessionData } from '../flight/cache.ts'
import { defaults } from '../flight/models.ts'
import { createRecording, emptyInput, Recorder } from '../flight/recorder.ts'
import { defaultView } from '../scene/camera.ts'
import type { Config } from '../types.ts'
import { airframe, density, gravity } from './airframe.ts'
import { remainingBody } from './airflow.ts'
import { airSample, dragFactor, normalFactor } from './compressibility.ts'
import { finKey } from './fins.ts'
import { DT, initialFrame, loads, step } from './index.ts'
import { norm, scale, sub } from './vector.ts'

const idle = emptyInput()
function near(actual: number, expected: number, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) < tolerance, `expected ${expected}, got ${actual}`)
}
function airRelease(speed: number): Config {
  const cfg = defaults()
  return {
    ...cfg,
    launcher: 'air',
    airSpeed: speed,
    airAltitude: 250,
    windSpeed: 0,
    elevation: 0,
    azimuth: 90,
    control: 'manual',
    recovery: 'off',
    finLimit: 40,
    servo: { ...cfg.servo, model: 'instant' },
  }
}

test('standard pressure, temperature, sound speed and density describe the same air', () => {
  const sea = airSample(0, 0)
  near(sea.pressure, 101325)
  near(sea.temperature, 288.15)
  near(sea.density, 1.225, 0.00001)
  near(sea.soundSpeed, 340.294, 0.001)
  near(sea.dynamicPressure, 0)
  for (const altitude of [-1000, 0, 5000, 11000, 15000, 20000]) {
    const air = airSample(altitude, 320)
    near(air.pressure, staticPressurePa(altitude)!)
    near(air.soundSpeed ** 2, (1.4 * air.pressure) / air.density)
    near(air.dynamicPressure, 0.7 * air.pressure * air.mach ** 2)
  }
  assert.ok(airSample(0, 320).mach < 1 && airSample(11000, 320).mach > 1)
  assert.deepEqual(standardAir(-1e8), standardAir(-1000))
  assert.ok(standardAir(25000).pressure < standardAir(20000).pressure)
})

test('Mach depends on airspeed including wind, tube shielding and touchdown height', () => {
  const cfg = { ...airRelease(330), windSpeed: 20, windAzimuth: 270, siteAltitude: 370 }
  const start = initialFrame(cfg)
  near(start.air!.mach, 350 / standardAir(620).soundSpeed)
  assert.ok(start.air!.mach > 1)
  const tube = initialFrame({ ...cfg, launcher: 'tube', railLength: 1 })
  assert.equal(tube.air!.mach, 0)
  assert.equal(tube.air!.dynamicPressure, 0)
  const landing = { ...start, position: { x: 0, y: 0.12, z: 0 }, velocity: { x: 10, y: -5, z: 0 } }
  const ground = step(cfg, landing, idle)
  assert.ok(ground.landed)
  assert.ok(ground.position.y > 0)
  near(ground.air!.pressure, staticPressurePa(cfg.siteAltitude + ground.position.y)!)
})

test('wave drag and normal response stay continuous through the speed of sound', () => {
  for (const mach of [0.7, 1, 1.1, 2]) {
    for (const curve of [dragFactor, normalFactor]) {
      near(curve(mach - 1e-8), curve(mach + 1e-8), 1e-6)
      assert.ok(Number.isFinite(curve(mach)) && curve(mach) > 0)
    }
  }
  assert.equal(dragFactor(0.3), 1)
  assert.ok(dragFactor(1) > 1 && dragFactor(1.1) > dragFactor(1.5))
  assert.ok(dragFactor(1.5) > 1)
  const cfg = airRelease(440)
  cfg.motor = {
    ...cfg.motor,
    curve: [
      [0, 0],
      [1, 0],
    ],
  }
  let frame = initialFrame(cfg)
  const base = airframe(cfg)
  let peak = 0
  for (let i = 0; i < 100; i++) {
    const prev = frame
    frame = step(cfg, prev, idle)
    const air = prev.air!
    const expected = 0.5 * air.density * frame.airspeed ** 2 * air.dragFactor * base.dragArea
    near(norm(frame.dragForce!), expected)
    assert.ok(frame.airspeed < prev.airspeed)
    peak = Math.max(peak, frame.loadDragFactor!)
  }
  assert.ok(peak > 1.59 && frame.air!.mach < 1)
  const ref = { ...cfg, rocket: { ...cfg.rocket, cd: 0 } }
  near(norm(step(ref, initialFrame(ref), idle).dragForce!), 0)
})

test('transonic airframe drag shares one force budget with the unscaled canopy', () => {
  // Axial motion isolates drag from rotational loads on offset components.
  const cfg = { ...airRelease(375), elevation: 90 }
  cfg.recovery = 'single'
  const prev = { ...initialFrame(cfg), time: 0.02, main: true, deployedAt: 0 }
  const frame = step(cfg, prev, idle)
  const area = airframe(cfg)
  const q = 0.5 * prev.air!.density * frame.airspeed ** 2
  assert.ok(prev.air!.dragFactor > 1 && frame.canopyDragArea > 0)
  near(frame.canopyLoad!, q * frame.canopyDragArea)
  near(norm(frame.dragForce!), q * (area.dragArea * prev.air!.dragFactor + frame.canopyDragArea))
  const specific = sub(frame.acceleration, gravity)
  const reactions = loads(cfg, frame)
  for (const part of cfg.rocket.parts) {
    const dragArea =
      part.type === 'parachute'
        ? frame.canopyDragArea
        : (area.partDragAreas.get(part.id) ?? 0) * prev.air!.dragFactor
    const external = scale(frame.velocity, (-q * dragArea) / frame.airspeed)
    near(reactions.find((r) => r.id === part.id)!.force, norm(sub(scale(specific, part.mass), external)))
  }
})

test('a shifted CG produces the corresponding thrust moment and reverses on mirror loss', () => {
  const cfg = airRelease(0)
  cfg.rocket = { ...cfg.rocket, cd: 0 }
  for (const index of [1, 2, 3, 4]) {
    const frame = initialFrame(cfg)
    frame.finFlow = {
      [finKey(cfg.finIds[0], index)]: { detached: true, stalled: false, efficiency: 0, detachedAt: 0 },
    }
    frame.mass = remainingBody(cfg.rocket, frame.finFlow).dryMass + cfg.motor.mass
    const next = step(cfg, frame, idle)
    const { offset, torque } = next.rotation!
    assert.ok(next.thrust > 0 && Math.hypot(offset!.down, offset!.right) > 0)
    near(torque.pitch, offset!.down * next.thrust)
    near(torque.yaw, offset!.right * next.thrust)
    near(torque.roll, 0)
    assert.equal(
      Math.sign(index === 1 || index === 3 ? torque.pitch : torque.yaw),
      index === 1 || index === 4 ? -1 : 1,
    )
  }
})

test('v9 recordings retain the exponential atmosphere and on-axis inertia until reset', () => {
  // Axial motion isolates drag from rotational loads on offset components.
  const cfg = { ...airRelease(375), elevation: 90 }
  const rec = new Recorder(cfg)
  rec.run = createRecording(cfg, [], 9)
  rec.toggle()
  rec.tick(DT)
  near(
    norm(rec.frame.dragForce!),
    0.5 * density(cfg.airAltitude) * rec.frame.airspeed ** 2 * airframe(cfg).dragArea,
  )
  rec.input.yaw = 0.5
  rec.input.roll = 0.5
  rec.tick(0.1)
  const saved = JSON.parse(JSON.stringify(sessionData(rec, defaultView)))
  const restored = resume(saved, { rockets: [cfg.rocket], motors: [cfg.motor] })!.rec
  assert.equal(restored.run.physicsVersion, 9)
  assert.deepEqual(restored.run.frames, rec.run.frames)
  assert.equal(restored.frame.air, undefined)
  assert.equal(restored.frame.rotation?.offset, undefined)
  restored.reset()
  assert.ok(restored.frame.air && restored.frame.rotation?.products)
})

test('the interval Cd uses the actual remaining drag area, excluding recovery drag', () => {
  const cfg = { ...airRelease(370), recovery: 'single' as const, elevation: 90 }
  const base = airframe(cfg)
  const [blade] = base.hinges
  const prev = { ...initialFrame(cfg), time: 0.05, main: true, deployedAt: 0 }
  prev.finFlow = { [blade.key]: { detached: true, detachedAt: 0, stalled: false, efficiency: 0 } }
  prev.mass = remainingBody(cfg.rocket, prev.finFlow).dryMass + cfg.motor.mass
  const next = step(cfg, prev, idle)
  const area = base.dragArea - base.partDragAreas.get(blade.fin.id)! / blade.fin.count
  const reference = Math.PI * (cfg.rocket.diameter / 2) ** 2
  assert.ok(next.canopyDragArea > 0)
  near(next.loadCd!, (area * prev.air!.dragFactor) / reference)
  assert.equal(step(cfg, prev, idle, 18).loadCd, undefined)
})
