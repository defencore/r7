import { CURRENT_PHYSICS, type PhysicsVersion } from './versions.ts'
import type { Config, Frame, Input } from '../types.ts'
import {
  activeFlaps,
  airframe,
  canopyArea,
  density,
  gravity,
  withAirDrag,
  withFlow,
} from './airframe.ts'
import { finLossEnabled, remainingBody, surfaceFlow } from './airflow.ts'
import { loadFactors, maxFinLoad } from './loads.ts'
import { checkWaypoint, steer, surfaceResponse } from './controls.ts'
import { DT, HZ, ended, rotationLimit } from './clock.ts'
import { windVector } from './wind.ts'
import { WakeStep } from './wake.ts'
import { HingeStep } from './hinges.ts'
import { crossflow } from './crossflow.ts'
import { motorProfile } from './motor.ts'
import { massProperties, massProperties3D } from './inertia.ts'
import { airSample, normalFactor } from './compressibility.ts'
import { advanceRotation, atRest } from './rotation.ts'
import { centerArm, tailAfterRotation } from './pose.ts'
import { checkGround, firstContact } from './ground.ts'
import { advanceTranslation } from './translation.ts'
import { platformHeight } from './platform.ts'
import { checkCanopy, deploy, updateApogee } from './recovery.ts'
import { add, bearing, norm, scale, sub, transportRight, turnTowards, zero } from './vector.ts'

export { loads } from './loads.ts'
export { DT }
export { CURRENT_PHYSICS, physicsVersions, type PhysicsVersion } from './versions.ts'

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
  const position = { x: 0, y: altitude, z: 0 }
  const airspeed =
    config.launcher === 'tube' && config.railLength > 0
      ? 0
      : norm(sub(velocity, windVector(config, position, 0, physicsVersion)))
  // No forces have been sampled at t=0. A launcher supports the vehicle,
  // while an air release starts with a gravity-only reference. The first
  // interval supplies the actual mean acceleration, including drag.
  const acceleration = air ? { ...gravity } : zero()
  const referenceRight = bearing(config.azimuth + 90)
  return {
    time: 0,
    position,
    ...(physicsVersion >= 14 &&
      rotation && {
        centerOfMass: add(
          position,
          centerArm(config.rocket.length, { direction, bank: 0, referenceRight }, rotation),
        ),
        apogeeTime: 0,
      }),
    releaseAltitude: altitude,
    onPad: !air,
    velocity,
    airspeed,
    ...(physicsVersion >= 10 && { air: airSample(config.siteAltitude + altitude, airspeed) }),
    direction,
    referenceRight,
    acceleration,
    speed,
    ...loadFactors(acceleration, direction),
    loadMass: mass,
    loadDirection: direction,
    canopyDragArea: 0,
    ...(physicsVersion >= 7 && { canopyLoad: 0 }),
    ...(physicsVersion >= 16 && { hingeMoments: {} }),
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

// A frame contains all mutable state. Stepping from a saved frame is identical
// to a continuous run with the same controls, independent of playback speed.
export function step(
  config: Config,
  prev: Frame,
  input: Input,
  physicsVersion: PhysicsVersion = CURRENT_PHYSICS,
): Frame {
  if (ended(prev)) return { ...prev, events: [] }
  const tick = (Math.round(prev.time * HZ) + 1) / HZ
  const base = airframe(config)
  const at = (dt: number) => advance(config, prev, input, physicsVersion, tick, dt, base)
  const full = at(DT)
  if (physicsVersion < 13 || !config.ground) return full
  const result = firstContact(prev, full, at, physicsVersion, base.reach)
  if (
    physicsVersion >= 19 &&
    result.contactTime !== undefined &&
    (config.windSpeedAt1km !== undefined || config.windGust)
  ) {
    // Contact can move the tail to the surface inside a partial tick.
    const wind = windVector(config, result.position, result.contactTime, physicsVersion)
    result.airspeed = norm(sub(result.velocity, wind))
    result.air = airSample(config.siteAltitude + result.position.y, result.airspeed)
  }
  return result
}

function advance(
  config: Config,
  prev: Frame,
  input: Input,
  physicsVersion: PhysicsVersion,
  tick: number,
  dt: number,
  base: ReturnType<typeof airframe>,
): Frame {
  const time = dt === DT ? tick : prev.time + dt
  const motor = motorProfile(config.motor)
  const impulse = motor.impulse(time)
  const thrust = (impulse - motor.impulse(prev.time)) / dt
  const body = remainingBody(config.rocket, prev.finFlow)
  const motorMass = motor.massAt(impulse, time)
  const nextMass = body.dryMass + motorMass
  // Logarithmic mean mass is exact for consumption proportional to impulse
  // and an interval approximation for independently sampled motor masses.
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

  const wind = windVector(config, prev.position, prev.time, physicsVersion)
  const passive = physicsVersion >= 13
  const rigid = physicsVersion >= 14
  const directional = physicsVersion >= 9
  const coupled = physicsVersion >= 10
  // The same interval mass and center apply to the local flow, hinge
  // moments and the rotational step, including immediately after a loss.
  const properties = coupled
    ? massProperties3D(config, mass, prev.finFlow, time - dt / 2)
    : physicsVersion >= 6
      ? massProperties(body === config.rocket ? config : { ...config, rocket: body }, mass)
      : undefined
  const canopy = canopyArea(config, prev, time - dt / 2)
  const altitude = prev.position.y + (oldPad ? 0 : config.siteAltitude)
  const relativeStart = sub(prev.velocity, wind)
  const startAir = coupled
    ? airSample(altitude, prev.onGuide && config.launcher === 'tube' ? prev.speed : norm(relativeStart))
    : undefined
  const rho = startAir?.density ?? density(altitude)
  const liftFactor = startAir ? normalFactor(startAir.mach) : 1
  const hinges =
    physicsVersion >= 16 && base.controlArea && !prev.onGuide && !onPad ? new HingeStep() : undefined
  const requested = steer(
    config,
    prev,
    input,
    relativeStart,
    rho,
    base,
    mass,
    dt,
    oldPad ? prev.position.y <= 0 : onPad,
    physicsVersion >= 5,
    liftFactor,
    passive,
    !!hinges,
    physicsVersion >= 19,
  )
  const wakes =
    physicsVersion >= 18 && base.stations.length > 1 && !onPad && !prev.onGuide
      ? new WakeStep(base, config.rocket.diameter / 2)
      : undefined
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
          tick,
          dt,
          events,
          directional,
          finLossEnabled(config, physicsVersion),
          startAir?.soundSpeed,
          passive,
          hinges,
          wakes,
        )
      : undefined
  const wake = wakes?.readings
  const surfaces = finFlow || wake ? withFlow(base, finFlow, tick, prev.finReference, wake) : base
  const geometry = startAir ? withAirDrag(base, surfaces, startAir.dragFactor) : surfaces
  const { dragArea, controlArea } = geometry
  const flaps =
    requested.finPressure && config.trailingEdge !== false
      ? activeFlaps(base, physicsVersion)
      : undefined
  const resolveBlades = rigid || surfaces !== base || (directional && base.sparse) || !!flaps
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
          dt,
          directional,
          flaps,
          passive,
          rigid,
          hinges,
          physicsVersion >= 19,
        )
      : requested
  const slope = rho * norm(relativeStart) * liftFactor
  const sideLoad =
    passive && !prev.onGuide && !onPad
      ? crossflow(geometry, prev, command.velocity, slope, mass, dt)
      : undefined
  const flowVelocity = sideLoad
    ? add(command.velocity, scale(sideLoad.force, dt / mass))
    : command.velocity
  const translation = advanceTranslation({
    config,
    prev,
    physicsVersion,
    dt,
    onPad,
    burning,
    legacyAxes: input.legacyAxes,
    mass,
    thrust,
    rho,
    area: dragArea + canopy,
    wind,
    flowVelocity,
    events,
  })
  const { velocity, direction, dragForce, resting, onGuide } = translation
  let { position } = translation
  if (prev.time < burnTime && !burning) events.push('Burnout')
  const acceleration = scale(sub(velocity, prev.velocity), 1 / dt)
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
        dt,
        directional && resolveBlades,
        thrust,
        liftFactor,
        passive ? flowVelocity : relativeStart,
        physicsVersion,
      )
    : {
        direction,
        bank: prev.bank + command.rollDelta,
        referenceRight: transportRight(prev.referenceRight, prev.direction, direction),
      }
  if (!motion) {
    return {
      ...prev,
      time: tick,
      phase: rotationLimit,
      events: ['Rotation unresolved · simulation stopped'],
    }
  }
  const { referenceRight } = motion
  if (rigid && properties && !prev.onGuide && !onPad) {
    position = tailAfterRotation(
      config.rocket.length,
      position,
      prev,
      { direction: motion.direction, bank: motion.bank, referenceRight },
      properties,
    )
  }
  const sampleBreeze =
    physicsVersion >= 19 && (config.windSpeedAt1km !== undefined || config.windGust)
      ? windVector(config, position, time, physicsVersion)
      : wind
  const frame: Frame = {
    ...prev,
    time: tick,
    events,
    velocity,
    position,
    ...motion,
    speed: norm(velocity),
    airspeed: onGuide && config.launcher === 'tube' ? norm(velocity) : norm(sub(velocity, sampleBreeze)),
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
    ...(passive && { crossflow: sideLoad }),
    steeringForce: command.force,
    steeringBySet: command.steeringBySet,
    dragForce,
    apogee: Math.max(prev.apogee, position.y),
  }
  if (startAir) {
    if (physicsVersion >= 19) frame.loadCd = dragArea / (Math.PI * (config.rocket.diameter / 2) ** 2)
    frame.loadDragFactor = startAir.dragFactor
    frame.air = airSample(config.siteAltitude + position.y, frame.airspeed)
  }
  if (physicsVersion >= 7) {
    frame.finFlow = finFlow
    if (finFlow !== prev.finFlow) frame.mass = remainingBody(config.rocket, finFlow).dryMass + motorMass
    frame.canopyLoad = canopy ? (norm(dragForce) * canopy) / (dragArea + canopy) : 0
    checkCanopy(config, prev, frame)
  }
  if (physicsVersion >= 16) {
    frame.deflections = command.deflections
    frame.pressureRatios = hinges?.ratios
    frame.hingeMoments =
      hinges?.moments(
        geometry,
        prev,
        flowVelocity,
        sideLoad || wake ? slope : 0,
        wake,
        physicsVersion >= 18 ? finFlow : undefined,
      ) ?? {}
  }
  if (wake) frame.wake = wake
  else if (prev.wake) delete frame.wake
  frame.maxFinLoad = maxFinLoad(geometry, frame)
  if (rigid && properties) {
    const end =
      frame.mass === mass && !config.motor.cgSamples && body === remainingBody(config.rocket, finFlow)
        ? properties
        : massProperties3D(config, frame.mass, finFlow, time)
    frame.centerOfMass = add(position, centerArm(config.rocket.length, frame, end))
  }

  if (resting) {
    frame.landed = !burning
    // A weak launch can return to the guide base before the motor stops.
    const returned = physicsVersion >= 15 && (!prev.onPad || prev.phase === 'Guide rollback')
    frame.phase = returned ? 'Guide rollback' : burning ? 'Ignition' : 'No liftoff'
    if (frame.phase === 'No liftoff') events.push(frame.phase)
    return frame
  }

  updateApogee(config, prev, frame, burning, physicsVersion)
  if (checkGround(config, prev, frame, base, physicsVersion)) return frame

  if (controlArea > 0) checkWaypoint(config, frame)
  if (!onGuide) deploy(config, frame, input)
  if (physicsVersion < 6 && (frame.main || frame.drogue)) {
    const vertical = { x: 0, y: 1, z: 0 }
    frame.direction = input.legacyAxes
      ? vertical
      : turnTowards(prev.direction, vertical, prev.referenceRight, Math.PI * dt)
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
