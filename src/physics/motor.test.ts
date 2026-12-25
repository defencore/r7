import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parseEng } from '../data/eng.ts'
import { defaults } from '../flight/models.ts'
import { emptyInput } from '../flight/recorder.ts'
import type { Motor } from '../types.ts'
import { DT, initialFrame, step } from './index.ts'
import { G } from './airframe.ts'
import { motorProfile } from './motor.ts'
import { massProperties } from './inertia.ts'

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-10, `expected ${expected}, got ${actual}`)
}

test('100 Hz flight samples recover each bundled RASP impulse and mass change', () => {
  const motors = parseEng(readFileSync('public/examples/motors.eng', 'utf8'))
  const expected = [
    { impulse: 29.7275, peak: 32, time: 0.08, duration: 2 },
    { impulse: 9.4925, peak: 14, time: 0.09, duration: 1.65 },
    { impulse: 62.39, peak: 52, time: 0.12, duration: 2.6 },
  ]
  assert.equal(motors.length, expected.length)
  for (const [i, motor] of motors.entries()) {
    const { impulse, peak, time, duration } = expected[i]
    const profile = motorProfile(motor)
    near(profile.totalImpulse, impulse)
    near(profile.averageThrust, impulse / duration)
    near(profile.peakThrust, peak)
    near(profile.peakTime, time)
    for (const [t, force] of motor.curve) near(profile.thrustAt(t), force)

    const config = { ...defaults(), motor, launcher: 'air' as const }
    let frame = initialFrame(config)
    let recorded = 0
    for (let tick = 0; tick <= Math.round(duration / DT); tick++) {
      frame = step(config, frame, emptyInput())
      recorded += frame.thrust * DT
    }
    near(recorded, impulse)
    near(frame.mass, config.rocket.dryMass + motor.mass - motor.propellant)
    near(frame.thrust, 0)
  }
})

test('an off-grid triangular peak preserves both partial intervals and its true peak', () => {
  const motor: Motor = {
    ...defaults().motor,
    curve: [
      [0.003, 40],
      [0.013, 0],
    ],
  }
  const profile = motorProfile(motor)
  near(profile.peakTime, 0.003)
  near(profile.peakThrust, 40)
  near(profile.thrustAt(-0.01), 0)
  near(profile.thrustAt(0), 0)
  near(profile.thrustAt(0.0015), 20)
  near(profile.thrustAt(0.01), 12)
  near(profile.thrustAt(0.02), 0)
  // Total triangle area is 0.260 N·s. Only 0.003 s × 12 N / 2 remains at 10 ms.
  near(profile.impulse(0.01), 0.242)
  near(profile.totalImpulse, 0.26)
  near(profile.impulse(0.02) - profile.impulse(0.01), 0.018)
  near(profile.massAt(0.13), motor.mass - motor.propellant / 2)
  const config = { ...defaults(), motor, launcher: 'air' as const }
  const first = step(config, initialFrame(config), emptyInput())
  const second = step(config, first, emptyInput())
  near(first.thrust, 24.2)
  near(second.thrust, 1.8)
})

test('embedded mass and center samples follow time, including the motor mount offset', () => {
  const c = defaults()
  c.launcher = 'air'
  c.rocket = { ...c.rocket, motorMountEnd: c.rocket.length + 0.01 }
  c.motor = {
    ...c.motor,
    length: 0.1,
    mass: 0.08,
    propellant: 0.04,
    curve: [
      [0, 0],
      [0.02, 5],
      [0.04, 0],
    ],
    massSamples: [0.08, 0.05, 0.04],
    cgSamples: [0.05, 0.06, 0.08],
  }
  const profile = motorProfile(c.motor)
  near(profile.massAt(0, 0), 0.08)
  near(profile.massAt(profile.impulse(0.01), 0.01), 0.065)
  near(profile.massAt(profile.totalImpulse, 1), 0.04)
  near(profile.centerAt(0.01), 0.055)
  near(profile.centerAt(1), 0.08)
  const dry = massProperties(c, c.rocket.dryMass).center
  const first = step(c, initialFrame(c), emptyInput())
  near(first.mass, c.rocket.dryMass + 0.065)
  const motorCenter = c.rocket.motorMountEnd! - c.motor.length + profile.centerAt(DT / 2)
  const motorMass = first.loadMass - c.rocket.dryMass
  near(first.rotation!.center, (dry * c.rocket.dryMass + motorMass * motorCenter) / first.loadMass)
})

test('burnout includes a gap between pulses and excludes only the trailing zero samples', () => {
  const profile = motorProfile({
    ...defaults().motor,
    curve: [
      [0, 8],
      [0.1, 0],
      [0.3, 0],
      [0.4, 8],
      [0.5, 0],
      [5, 0],
    ],
  })
  near(profile.peakTime, 0)
  near(profile.thrustAt(0), 8)
  near(profile.thrustAt(0.2), 0)
  near(profile.impulse(0.2), 0.4)
  near(profile.thrustAt(0.4), 8)
  near(profile.burnTime, 0.5)
  near(profile.legacyBurnTime, 5)
  near(profile.impulse(0.5), 1.2)
  near(profile.impulse(5), 1.2)
  near(profile.averageThrust, 2.4)
})

test('vertical thrust reproduces the variable-mass velocity and accelerometer integral', () => {
  const c = defaults()
  c.rocket = { ...c.rocket, cd: 0 }
  c.launcher = 'air'
  c.elevation = 90
  c.windSpeed = 0
  c.recovery = 'off'
  const start = initialFrame(c)
  const profile = motorProfile(c.motor)
  let frame = start
  let accumulated = 0
  while (frame.time < profile.burnTime) {
    frame = step(c, frame, emptyInput())
    accumulated += frame.g * G * DT
    const ideal = (profile.totalImpulse / c.motor.propellant) * Math.log(start.mass / frame.mass)
    near(frame.velocity.y - start.velocity.y, ideal - G * frame.time)
    near(accumulated, ideal)
    near(frame.g, frame.axialG)
    near(frame.g, frame.thrust / (G * frame.loadMass))
    near(frame.impulse, profile.impulse(frame.time))
  }
  near(frame.impulse, 29.7275)
})

test('wind changes airspeed but does not change the impulse delivered by the motor', () => {
  const c = { ...defaults(), launcher: 'air' as const, elevation: 90, airSpeed: 40, windSpeed: 30 }
  const start = initialFrame(c)
  near(start.speed, 40)
  near(start.airspeed, 50)
  const still = { ...c, windSpeed: 0 }
  const calm = step(still, initialFrame(still), emptyInput())
  const wind = step(c, start, emptyInput())
  near(calm.airspeed, calm.speed)
  near(calm.impulse, wind.impulse)
  near(calm.mass, wind.mass)
  assert.ok(wind.airspeed > wind.speed)
})
