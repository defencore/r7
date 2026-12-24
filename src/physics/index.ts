import type { Config, Frame, Input, Vec } from '../types.ts'
import { airframe, canopyArea, density, gravity } from './airframe.ts'
import { loadFactors, maxFinLoad } from './loads.ts'
import { checkWaypoint, steer } from './controls.ts'
import { motorProfile } from './motor.ts'
import { platformHeight } from './platform.ts'
import { deploy } from './recovery.ts'
import {
  add,
  bearing,
  dot,
  norm,
  scale,
  sub,
  transportRight,
  turnTowards,
  unit,
  zero,
} from './vector.ts'

export { loads } from './loads.ts'
const HZ = 100
export const DT = 1 / HZ
export const CURRENT_PHYSICS = 5
export type PhysicsVersion = 2 | 3 | 4 | typeof CURRENT_PHYSICS

export function initialFrame(config: Config, physicsVersion: PhysicsVersion = CURRENT_PHYSICS): Frame {
  const air = config.launcher === 'air'
  const altitude = air
    ? config.airAltitude
    : physicsVersion < 4
      ? 0
      : platformHeight(config.rocket, config.launcher)
  const direction = bearing(config.azimuth, config.elevation)
  const speed = air ? config.airSpeed : 0
  const mass = config.rocket.dryMass + config.motor.mass
  const velocity = scale(direction, speed)
  const acceleration = zero()
  return {
    time: 0,
    position: { x: 0, y: altitude, z: 0 },
    releaseAltitude: altitude,
    onPad: !air,
    velocity,
    airspeed:
      config.launcher === 'tube' && config.railLength > 0
        ? 0
        : norm(sub(velocity, scale(bearing(config.windAzimuth), config.windSpeed))),
    direction,
    referenceRight: bearing(config.azimuth + 90),
    acceleration,
    speed,
    ...loadFactors(acceleration, direction),
    loadMass: mass,
    loadDirection: direction,
    canopyDragArea: 0,
    finPressure: 0,
    maxFinLoad: 0,
    mass,
    thrust: 0,
    impulse: 0,
    phase: 'Ready',
    apogee: altitude,
    onGuide: (config.launcher === 'rail' || config.launcher === 'tube') && config.railLength > 0,
    main: false,
    drogue: false,
    landed: false,
    events: [],
    waypoint: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
    bank: 0,
    power: 1,
  }
}

// Solve v + k*dt*|v|*v = u for the new air-relative velocity v. This implicit
// quadratic drag update cannot reverse the velocity, even on canopy opening.
function damp(u: Vec, k: number) {
  return scale(u, 2 / (1 + Math.sqrt(1 + 4 * DT * k * norm(u))))
}

function attitude(previous: Frame, relative: Vec, burning: boolean): Vec {
  const speed = norm(relative)
  const target = unit(relative, previous.direction)
  if (!burning && dot(target, previous.direction) < -0.99) return target
  // Approximate weathercocking without instantaneous rotation at liftoff.
  const rate = Math.min(30, 0.065 * speed ** 2 + (burning ? 0 : 4))
  const old = Math.exp(-rate * DT)
  return unit(add(scale(previous.direction, old), scale(target, 1 - old)), previous.direction)
}

// A frame contains all mutable state. Stepping from a saved frame is identical
// to a continuous run with the same controls, independent of playback speed.
export function step(
  config: Config,
  prev: Frame,
  input: Input,
  physicsVersion: PhysicsVersion = CURRENT_PHYSICS,
): Frame {
  if (prev.landed) return { ...prev, events: [] }
  const time = (Math.round(prev.time * HZ) + 1) / HZ
  const motor = motorProfile(config.motor)
  const impulse = motor.impulse(time)
  const thrust = (impulse - motor.impulse(prev.time)) / DT
  const nextMass = config.rocket.dryMass + motor.massAt(impulse)
  // With propellant consumed in proportion to impulse, integrating dI/m
  // over the step gives ΔI divided by the logarithmic mean mass.
  const legacy = physicsVersion === 2
  const consumed = prev.mass - nextMass
  const mass = Math.max(
    1e-6,
    legacy || consumed <= 0 ? (nextMass + prev.mass) / 2 : consumed / Math.log1p(consumed / nextMass),
  )
  const burnTime = legacy ? motor.legacyBurnTime : motor.burnTime
  const burning = time < burnTime
  const air = config.launcher === 'air'
  const oldPad = physicsVersion < 4
  const onPad = oldPad ? !air && prev.position.y <= 0 && prev.speed === 0 : prev.onPad
  const events: string[] = []
  if (prev.time === 0) {
    events.push('Ignition')
    if (air) events.push('Air release')
  }

  const wind = scale(bearing(config.windAzimuth), config.windSpeed)
  const geometry = airframe(config)
  const { dragArea, controlArea } = geometry
  const canopy = canopyArea(config, prev, time - DT / 2)
  const rho = density(prev.position.y + (oldPad ? 0 : config.siteAltitude))
  const k = (0.5 * rho * (dragArea + canopy)) / mass
  const command = steer(
    config,
    prev,
    input,
    sub(prev.velocity, wind),
    rho,
    geometry,
    mass,
    DT,
    oldPad ? prev.position.y <= 0 : onPad,
    physicsVersion >= 5,
  )
  const applied = add(gravity, scale(prev.direction, thrust / mass))
  let velocity: Vec, dragForce: Vec
  let direction = prev.direction
  let onGuide = prev.onGuide
  let resting = false

  if (onGuide || onPad) {
    // A tube screens the vehicle from external wind until the tail clears.
    const along = dot(prev.velocity, direction) + dot(applied, direction) * DT
    const breeze = config.launcher === 'tube' || onPad ? 0 : dot(wind, direction)
    const speed =
      config.launcher === 'tube'
        ? along
        : breeze + dot(damp(scale(direction, along - breeze), k), direction)
    // Release along the launch axis. A horizontal free launch starts falling
    // immediately after release, even though it has no upward thrust.
    resting = onPad && (speed <= 0 || (oldPad && !onGuide && applied.y <= 0))
    velocity = resting ? zero() : onGuide ? scale(direction, speed) : scale(applied, DT)
    dragForce = resting || !onGuide ? zero() : scale(direction, ((speed - along) * mass) / DT)
    if (onPad && !resting) events.push('Liftoff')
  } else {
    const u = add(command.velocity, scale(applied, DT))
    const relative = damp(u, k)
    velocity = add(wind, relative)
    dragForce = scale(sub(relative, u), mass / DT)
    if (!prev.main && !prev.drogue) {
      direction = attitude(prev, relative, burning)
      if (!input.legacyAxes)
        direction = turnTowards(prev.direction, direction, prev.referenceRight, Math.PI * DT)
    }
  }

  let position = add(prev.position, scale(add(prev.velocity, velocity), DT / 2))
  if (onGuide) {
    const travel = dot(position, direction) - prev.releaseAltitude * direction.y
    if (travel >= config.railLength) {
      onGuide = false
      events.push(config.launcher === 'tube' ? 'Tube exit' : 'Rail exit')
    } else if (!oldPad && !onPad && travel <= 0 && dot(velocity, direction) <= 0) {
      // A vehicle that rolls back cannot slide through the launcher floor.
      position = { x: 0, y: prev.releaseAltitude, z: 0 }
      velocity = zero()
      resting = true
      events.push('Guide rollback')
    }
  }
  if (prev.time < burnTime && !burning) events.push('Burnout')
  const acceleration = scale(sub(velocity, prev.velocity), 1 / DT)
  const frame: Frame = {
    ...prev,
    time,
    events,
    velocity,
    position,
    direction,
    referenceRight: transportRight(prev.referenceRight, prev.direction, direction),
    speed: norm(velocity),
    airspeed: onGuide && config.launcher === 'tube' ? norm(velocity) : norm(sub(velocity, wind)),
    thrust,
    impulse,
    mass: nextMass,
    acceleration,
    ...loadFactors(acceleration, prev.direction),
    loadDirection: prev.direction,
    loadMass: mass,
    canopyDragArea: canopy,
    finPressure: command.finPressure,
    onPad: resting,
    onGuide,
    aim: config.control === 'manual' ? input.aim : undefined,
    servo: command.servo,
    pitch: command.pitch,
    yaw: command.yaw,
    roll: command.roll,
    power: command.power,
    bank: prev.bank + command.rollDelta,
    steeringForce: command.force,
    dragForce,
    apogee: Math.max(prev.apogee, position.y),
  }
  frame.maxFinLoad = maxFinLoad(geometry, frame)

  if (resting) {
    frame.landed = !burning
    frame.phase = burning ? 'Ignition' : 'No liftoff'
    if (!burning) events.push('No liftoff')
    return frame
  }

  // A brief dip while thrust ramps up after a stationary air release is
  // not an apex. A falling-only release still qualifies after burnout.
  const atRelease = !legacy && (air || !oldPad) && prev.apogee <= prev.releaseAltitude
  const reachedApex = atRelease ? !burning : prev.velocity.y >= 0
  if (!prev.passedApogee && (oldPad || !onGuide) && velocity.y < 0 && reachedApex) {
    frame.passedApogee = true
    events.push('Apogee')
  }
  if ((oldPad || config.ground) && position.y <= 0 && velocity.y <= 0) {
    // Interpolate to ground level but keep the last pre-impact speed. No
    // impact impulse is modeled. The event timestamp remains on the 100 Hz grid.
    const f = prev.position.y / Math.max(1e-12, prev.position.y - position.y)
    frame.position = add(prev.position, scale(sub(position, prev.position), f))
    frame.position.y = 0
    frame.landed = true
    frame.phase = 'Landed'
    events.push('Touchdown')
    return frame
  }

  if (controlArea > 0) checkWaypoint(config, frame)
  if (!onGuide) deploy(config, frame, input)
  if (frame.main || frame.drogue) {
    const vertical = { x: 0, y: 1, z: 0 }
    frame.direction = input.legacyAxes
      ? vertical
      : turnTowards(prev.direction, vertical, prev.referenceRight, Math.PI * DT)
    frame.referenceRight = transportRight(prev.referenceRight, prev.direction, frame.direction)
  }
  frame.phase = frame.main
    ? 'Main'
    : frame.drogue
      ? 'Drogue'
      : burning
        ? 'Powered'
        : velocity.y < 0
          ? 'Descending'
          : 'Coasting'
  return frame
}
