import type { Config, Frame, Input, Vec } from '../types.ts'
import { airframe, canopyArea, density, gravity, withAirDrag, withFlow } from './airframe.ts'
import { remainingBody, surfaceFlow } from './airflow.ts'
import { loadFactors, maxFinLoad } from './loads.ts'
import { checkWaypoint, steer, surfaceResponse } from './controls.ts'
import { motorProfile } from './motor.ts'
import { massProperties, massProperties3D } from './inertia.ts'
import { airSample, normalFactor } from './compressibility.ts'
import { advanceRotation, atRest } from './rotation.ts'
import { platformHeight } from './platform.ts'
import { checkCanopy, deploy } from './recovery.ts'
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
export const CURRENT_PHYSICS = 10
export const physicsVersions = [2, 3, 4, 5, 6, 7, 8, 9, CURRENT_PHYSICS] as const
export type PhysicsVersion = (typeof physicsVersions)[number]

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
  const rotation =
    physicsVersion >= 10
      ? atRest(massProperties3D(config, mass))
      : physicsVersion >= 6
        ? atRest(massProperties(config, mass))
        : undefined
  const velocity = scale(direction, speed)
  const airspeed =
    config.launcher === 'tube' && config.railLength > 0
      ? 0
      : norm(sub(velocity, scale(bearing(config.windAzimuth), config.windSpeed)))
  // No forces have been sampled at t=0. A launcher supports the vehicle,
  // while an air release starts with a gravity-only reference. The first
  // interval supplies the actual mean acceleration, including drag.
  const acceleration = air ? { ...gravity } : zero()
  return {
    time: 0,
    position: { x: 0, y: altitude, z: 0 },
    releaseAltitude: altitude,
    onPad: !air,
    velocity,
    airspeed,
    ...(physicsVersion >= 10 && { air: airSample(config.siteAltitude + altitude, airspeed) }),
    direction,
    referenceRight: bearing(config.azimuth + 90),
    acceleration,
    speed,
    ...loadFactors(acceleration, direction),
    loadMass: mass,
    loadDirection: direction,
    canopyDragArea: 0,
    ...(physicsVersion >= 7 && { canopyLoad: 0 }),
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
    ...(rotation && { rotation }),
    ...(physicsVersion >= 8 && rotation && { finReference: rotation.center }),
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
  const body = remainingBody(config.rocket, prev.finFlow)
  const nextMass = body.dryMass + motor.massAt(impulse)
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
  const base = airframe(config)
  const directional = physicsVersion >= 9
  const coupled = physicsVersion >= 10
  // The same interval mass and center apply to the local flow, hinge
  // moments and the rotational step, including immediately after a loss.
  const properties = coupled
    ? massProperties3D(config, mass, prev.finFlow)
    : physicsVersion >= 6
      ? massProperties(body === config.rocket ? config : { ...config, rocket: body }, mass)
      : undefined
  const canopy = canopyArea(config, prev, time - DT / 2)
  const altitude = prev.position.y + (oldPad ? 0 : config.siteAltitude)
  const relativeStart = sub(prev.velocity, wind)
  const startAir = coupled
    ? airSample(altitude, prev.onGuide && config.launcher === 'tube' ? prev.speed : norm(relativeStart))
    : undefined
  const rho = startAir?.density ?? density(altitude)
  const liftFactor = startAir ? normalFactor(startAir.mach) : 1
  const requested = steer(
    config,
    prev,
    input,
    relativeStart,
    rho,
    base,
    mass,
    DT,
    oldPad ? prev.position.y <= 0 : onPad,
    physicsVersion >= 5,
    liftFactor,
  )
  const finFlow =
    physicsVersion >= 7 && properties
      ? surfaceFlow(
          config,
          base,
          prev,
          requested,
          relativeStart,
          properties,
          rho,
          time,
          DT,
          events,
          directional,
          startAir?.soundSpeed,
        )
      : undefined
  const surfaces = finFlow ? withFlow(base, finFlow, time, prev.finReference) : base
  const geometry = startAir ? withAirDrag(base, surfaces, startAir.dragFactor) : surfaces
  const { dragArea, controlArea } = geometry
  const k = (0.5 * rho * (dragArea + canopy)) / mass
  const resolveBlades = surfaces !== base || (directional && base.sparse)
  const command =
    properties && resolveBlades
      ? surfaceResponse(
          config,
          prev,
          requested,
          relativeStart,
          geometry,
          finFlow,
          properties,
          mass,
          DT,
          directional,
        )
      : requested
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
    if (physicsVersion < 6 && !prev.main && !prev.drogue) {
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
  const motion = properties
    ? advanceRotation(
        config,
        prev,
        geometry,
        command,
        relativeStart,
        rho,
        properties,
        dragForce,
        canopy,
        DT,
        directional && resolveBlades,
        thrust,
        liftFactor,
      )
    : { direction, bank: prev.bank + command.rollDelta }
  const frame: Frame = {
    ...prev,
    time,
    events,
    velocity,
    position,
    ...motion,
    referenceRight: transportRight(prev.referenceRight, prev.direction, motion.direction),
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
    steeringForce: command.force,
    steeringBySet: command.steeringBySet,
    dragForce,
    apogee: Math.max(prev.apogee, position.y),
  }
  if (startAir) {
    frame.loadDragFactor = startAir.dragFactor
    frame.air = airSample(config.siteAltitude + position.y, frame.airspeed)
  }
  if (physicsVersion >= 7) {
    frame.finFlow = finFlow
    if (finFlow !== prev.finFlow)
      frame.mass = remainingBody(config.rocket, finFlow).dryMass + motor.massAt(impulse)
    frame.canopyLoad = canopy ? (norm(dragForce) * canopy) / (dragArea + canopy) : 0
    checkCanopy(config, prev, frame)
  }
  frame.maxFinLoad = maxFinLoad(geometry, frame)

  if (resting) {
    frame.landed = !burning
    frame.phase = burning ? 'Ignition' : 'No liftoff'
    if (!burning) events.push('No liftoff')
    return frame
  }

  // A powered dip can precede another climb. Arm automatic recovery at
  // burnout, including flights already descending at that point. Older
  // recordings only waited if the vehicle had never climbed above release.
  const waitForBurnout =
    physicsVersion >= 9 || (!legacy && (air || !oldPad) && prev.apogee <= prev.releaseAltitude)
  const reachedApex = waitForBurnout ? !burning : prev.velocity.y >= 0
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
    if (startAir) frame.air = airSample(config.siteAltitude, frame.airspeed)
    frame.landed = true
    frame.phase = 'Landed'
    events.push('Touchdown')
    return frame
  }

  if (controlArea > 0) checkWaypoint(config, frame)
  if (!onGuide) deploy(config, frame, input)
  if (physicsVersion < 6 && (frame.main || frame.drogue)) {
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
