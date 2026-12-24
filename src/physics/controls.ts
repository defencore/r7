import type { Config, Frame, Input, Vec } from '../types.ts'
import { add, bodyAxes, dot, norm, scale, sub, transportRight, unit, zero } from './vector.ts'

import { mix, type Command } from './fins.ts'
import type { airframe } from './airframe.ts'
import { moveFins, neutral } from './servo.ts'
import { angleRequest } from './angles.ts'

type Steering = Command & {
  velocity: Vec
  force: Vec
  finPressure: number
  rollDelta: number
  servo?: Frame['servo']
}

// Educational model. Rotate air-relative velocity without adding speed.
// Body roll is still a bounded rate driven by the achieved control deflection.
export function steer(
  config: Config,
  state: Frame,
  input: Input,
  relative: Vec,
  rho: number,
  geometry: ReturnType<typeof airframe>,
  mass: number,
  dt: number,
  onPad: boolean,
  useServo: boolean,
): Steering {
  const { controlArea } = geometry
  const speed = norm(relative)
  const idle = {
    velocity: relative,
    force: zero(),
    finPressure: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
    rollDelta: 0,
    power: input.power,
  }
  if (!controlArea || !config.finLimit) return idle
  const dynamic = useServo && config.servo.model !== 'instant'
  const center = { ...neutral, power: input.power }
  if (state.main || state.drogue) {
    // No steering under a canopy. Discard pending commands and return the
    // hinges to neutral at the chosen rate, without adding a steering load.
    if (!dynamic || !(state.pitch || state.yaw || state.roll)) return idle
    return { ...idle, ...moveFins(config, geometry, state, center, dt, true) }
  }
  const manual = config.control === 'manual'
  if (state.onGuide || onPad || speed < 1) {
    // The rail or tube holds the fins neutral. Keep the requested input
    // available for the log while the actual deflection and load are zero.
    if (useServo && state.onGuide) return manual ? { ...idle, servo: { target: mix(input) } } : idle
    if (!dynamic) return manual ? { ...idle, ...mix(input) } : idle
    return { ...idle, ...moveFins(config, geometry, state, manual ? mix(input) : center, dt) }
  }
  const forward = scale(relative, 1 / speed)
  const right = input.legacyAxes
    ? undefined
    : transportRight(state.referenceRight, state.direction, forward)
  const { pitchAxis, yawAxis } = bodyAxes(forward, config.azimuth, state.bank, right)
  let request =
    manual && input.aim ? angleRequest(input.aim, state.bank, forward, pitchAxis, yawAxis) : mix(input)
  if (!manual) {
    const waypoint = config.waypoints[state.waypoint]
    if (!waypoint) {
      if (!dynamic) return idle
      request = center
    } else {
      const offset = unit(sub(waypoint, state.position), forward)
      request = mix({
        pitch: 4 * dot(offset, pitchAxis),
        yaw: 4 * dot(offset, yawAxis),
        roll: 0,
        power: 1,
      })
    }
  }
  const command = dynamic ? moveFins(config, geometry, state, request, dt) : request
  const { pitch, yaw, roll } = command
  const gain = config.finLimit / 20
  const response = Math.min(1, speed / 30, controlArea / 0.01)
  const rollDelta = 180 * gain * response * roll * dt
  const strength = Math.hypot(pitch, yaw)
  const forceLimit = 0.5 * rho * speed ** 2 * controlArea * 0.12
  if (strength < 1e-8) {
    // Roll is prescribed. Estimate the opposing loads with the same linear
    // response as a small turn. They do not add a net translation.
    const finPressure = roll ? (forceLimit * gain) / controlArea : 0
    return { ...idle, ...command, rollDelta, finPressure }
  }
  const direction = scale(add(scale(pitchAxis, pitch), scale(yawAxis, yaw)), 1 / strength)
  const angle = Math.min(Math.PI / 2, (forceLimit * gain * strength) / (mass * speed)) * dt
  const lateralSpeed = speed * Math.sin(angle)
  const velocity = add(scale(relative, Math.cos(angle)), scale(direction, lateralSpeed))
  return {
    ...command,
    rollDelta,
    // Resolve only the transverse part of the actual capped turn. The
    // chord's small streamwise component is not a normal force.
    finPressure: (mass * lateralSpeed) / (dt * controlArea * strength),
    velocity,
    force: scale(sub(velocity, relative), mass / dt),
  }
}

export function checkWaypoint(config: Config, frame: Frame) {
  if (config.control !== 'waypoints' || frame.main || frame.drogue) return
  const index = frame.waypoint
  const point = config.waypoints[index]
  if (!point) return
  const origin = config.waypoints[index - 1] ?? {
    x: 0,
    y: frame.releaseAltitude,
    z: 0,
  }
  const remaining = sub(point, frame.position)
  const reached = norm(remaining) <= 2
  // Advance on crossing the waypoint plane, even if insufficient control
  // authority made the craft miss. Only log a hit inside the capture radius.
  if (reached || dot(remaining, sub(point, origin)) <= 0) {
    frame.waypoint++
    frame.events.push(`Waypoint ${index + 1} ${reached ? 'reached' : 'passed'}`)
  }
}
