import type { Config, FinAxes, FinFlowMap, Frame, Input, Vec } from '../types.ts'
import { add, bodyAxes, dot, norm, scale, sub, transportRight, unit, zero } from './vector.ts'

import { finFraction, finSide, mix, type Command } from './fins.ts'
import type { airframe } from './airframe.ts'
import { moveFins, neutral } from './servo.ts'
import { angleRequest } from './angles.ts'

type Steering = Command & {
  velocity: Vec
  force: Vec
  finPressure: number
  rawPressure: number
  rollDelta: number
  couple?: FinAxes
  steeringBySet?: Frame['steeringBySet']
  servo?: Frame['servo']
}

// Effective fin lift turns the air-relative velocity without adding speed.
// Only legacy recordings prescribe the roll angle directly from the controls.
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
  liftFactor = 1,
): Steering {
  const { controlArea } = geometry
  const speed = norm(relative)
  const idle = {
    velocity: relative,
    force: zero(),
    finPressure: 0,
    rawPressure: 0,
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
  const rollDelta = state.rotation
    ? 0
    : 180 * gain * Math.min(1, speed / 30, controlArea / 0.01) * roll * dt
  const strength = Math.hypot(pitch, yaw)
  const forceLimit = 0.5 * rho * speed ** 2 * controlArea * 0.12 * liftFactor
  const rawPressure = (forceLimit * gain) / controlArea
  if (strength < 1e-8) {
    // Opposing loads generate a roll couple without net translation.
    return { ...idle, ...command, rollDelta, rawPressure, finPressure: roll ? rawPressure : 0 }
  }
  const direction = scale(add(scale(pitchAxis, pitch), scale(yawAxis, yaw)), 1 / strength)
  const angle = Math.min(Math.PI / 2, (forceLimit * gain * strength) / (mass * speed)) * dt
  const lateralSpeed = speed * Math.sin(angle)
  const velocity = add(scale(relative, Math.cos(angle)), scale(direction, lateralSpeed))
  return {
    ...command,
    rollDelta,
    rawPressure,
    // Resolve only the transverse part of the actual capped turn. The
    // chord's small streamwise component is not a normal force.
    finPressure: (mass * lateralSpeed) / (dt * controlArea * strength),
    velocity,
    force: scale(sub(velocity, relative), mass / dt),
  }
}

// Resolve the actual blade projections before limiting the turn. A command
// for a missing axis must not reduce the load on an intact axis. Replays
// through v8 start from the pressure already limited by the intact set.
export function surfaceResponse(
  config: Config,
  prev: Frame,
  command: Steering,
  relative: Vec,
  geometry: ReturnType<typeof airframe>,
  flow: FinFlowMap | undefined,
  properties: Pick<NonNullable<Frame['rotation']>, 'center' | 'offset'>,
  mass: number,
  dt: number,
  directional: boolean,
): Steering {
  if (!command.finPressure) return command
  const speed = norm(relative)
  const { center, offset: cg } = properties
  const pressure = directional ? command.rawPressure : command.finPressure
  const sets =
    directional && config.finIds.length > 1
      ? new Map<string, { pitch: number; yaw: number }>()
      : undefined
  let pitch = 0,
    yaw = 0,
    loaded = false
  const couple = { pitch: 0, yaw: 0, roll: 0 }
  for (const h of geometry.hinges) {
    if (!geometry.selected(h.fin)) continue
    const side = finSide(h.offset, prev.finReference)
    const normal =
      pressure * h.projectedArea * finFraction(h.angle, command, side) * (flow?.[h.key]?.efficiency ?? 1)
    const lever = prev.finReference === undefined ? Math.abs(h.offset - center) : h.offset - center
    const p = side * normal * h.sin
    const y = side * normal * h.cos
    pitch += p
    yaw += y
    if (normal) loaded = true
    if (sets) {
      const set = sets.get(h.fin.id) ?? { pitch: 0, yaw: 0 }
      set.pitch += p
      set.yaw += y
      sets.set(h.fin.id, set)
    }
    couple.pitch += normal * h.sin * lever
    couple.yaw += normal * h.cos * lever
    const rollArm = cg ? h.radius + cg.right * h.sin - cg.down * h.cos : h.radius
    couple.roll += normal * rollArm
  }
  const lateral = Math.hypot(pitch, yaw)
  if (lateral < 1e-12 && !sets)
    return {
      ...command,
      velocity: relative,
      force: zero(),
      couple,
      finPressure: loaded || !directional ? pressure : 0,
    }
  const forward = scale(relative, 1 / speed)
  const right = transportRight(prev.referenceRight, prev.direction, forward)
  const axes = bodyAxes(forward, config.azimuth, prev.bank, right)
  const tangent = (p: number, y: number) => add(scale(axes.pitchAxis, p), scale(axes.yawAxis, y))
  const turn = lateral >= 1e-12
  let factor = 1
  if (turn) {
    if (directional) {
      const angle = Math.min(Math.PI / 2, lateral / (mass * speed)) * dt
      factor = (speed * Math.sin(angle) * mass) / (dt * lateral)
    } else {
      const limit = speed * Math.sin((Math.PI * dt) / 2)
      factor = Math.min(1, (limit * mass) / (dt * lateral))
    }
  }
  const transverse = turn ? (dt * lateral * factor) / mass : 0
  couple.pitch *= factor
  couple.yaw *= factor
  couple.roll *= factor
  const axialSpeed = Math.sqrt(Math.max(0, speed ** 2 - transverse ** 2))
  const velocity = !turn
    ? relative
    : add(scale(forward, axialSpeed), scale(tangent(pitch, yaw), transverse / lateral))
  const force = scale(sub(velocity, relative), mass / dt)
  // Share the small axial component of the turn chord in proportion to
  // each set's contribution along the resultant. Opposing loads can cancel.
  let steeringBySet: Map<string, Vec> | undefined
  if (sets) {
    steeringBySet = new Map()
    // Rationalize (axialSpeed - speed) to avoid cancellation on tiny turns.
    const axial = turn ? -(dt * factor ** 2) / (mass * (axialSpeed + speed)) : 0
    for (const [id, set] of sets) {
      const along = axial * (pitch * set.pitch + yaw * set.yaw)
      steeringBySet.set(id, add(scale(tangent(set.pitch, set.yaw), factor), scale(forward, along)))
    }
  }
  return {
    ...command,
    finPressure: loaded || !directional ? pressure * factor : 0,
    steeringBySet,
    couple,
    velocity,
    force,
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
