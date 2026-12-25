import type { Config, FinAxes, FinFlowMap, Frame, Input, Vec } from '../types.ts'
import { add, bodyAxes, cross, dot, norm, scale, sub, transportRight, unit, zero } from './vector.ts'

import { finKey, finSide, type Command } from './fins.ts'
import { mixControls, routedFraction } from './routing.ts'
import type { airframe } from './airframe.ts'
import type { Flap } from './flaps.ts'
import type { HingeStep } from './hinges.ts'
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
  holdAttitude = false,
  loadServos = false,
  resolveLater = false,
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
  function actuate(request: Command, bypassDelay = false) {
    return moveFins(
      config,
      geometry,
      state,
      request,
      dt,
      bypassDelay,
      loadServos ? state.hingeMoments : undefined,
    )
  }
  if (state.main || state.drogue) {
    // No steering under a canopy. Discard pending commands and return the
    // hinges to neutral at the chosen rate, without adding a steering load.
    if (!dynamic || !(state.pitch || state.yaw || state.roll || state.deflections)) return idle
    return { ...idle, ...actuate(center, true) }
  }
  const manual = config.control === 'manual'
  if (state.onGuide || onPad || speed < 1) {
    // The rail or tube holds the fins neutral. Keep the requested input
    // available for the log while the actual deflection and load are zero.
    if (useServo && state.onGuide)
      return manual ? { ...idle, servo: { target: mixControls(config, input) } } : idle
    if (!dynamic) return manual ? { ...idle, ...mixControls(config, input) } : idle
    return { ...idle, ...actuate(manual ? mixControls(config, input) : center) }
  }
  const forward = scale(relative, 1 / speed)
  const right = input.legacyAxes
    ? undefined
    : transportRight(state.referenceRight, state.direction, forward)
  const { pitchAxis, yawAxis } = bodyAxes(forward, config.azimuth, state.bank, right)
  let request: Command
  if (!manual) {
    const waypoint = config.waypoints[state.waypoint]
    if (!waypoint) {
      if (!dynamic) return idle
      request = center
    } else {
      const offset = unit(sub(waypoint, state.position), forward)
      request = mixControls(config, {
        pitch: 4 * dot(offset, pitchAxis),
        yaw: 4 * dot(offset, yawAxis),
        roll: 0,
        power: 1,
      })
    }
  } else if (input.aim) {
    // The display and Hold here use the nose and bank. Through v12 the
    // controller instead tracked the air-relative path, which can differ
    // in a crosswind. Keep the velocity axes for the actual turn below.
    const nose = holdAttitude ? state.direction : forward
    const axes = holdAttitude
      ? bodyAxes(nose, config.azimuth, state.bank, state.referenceRight)
      : { pitchAxis, yawAxis }
    request = mixControls(
      config,
      angleRequest(input.aim, state.bank, nose, axes.pitchAxis, axes.yawAxis),
    )
  } else request = mixControls(config, input)
  const command = dynamic ? actuate(request) : request
  const { pitch, yaw, roll } = command
  const gain = config.finLimit / 20
  const rollDelta = state.rotation
    ? 0
    : 180 * gain * Math.min(1, speed / 30, controlArea / 0.01) * roll * dt
  const strength = Math.hypot(pitch, yaw)
  const forceLimit = 0.5 * rho * speed ** 2 * controlArea * 0.12 * liftFactor
  const rawPressure = (forceLimit * gain) / controlArea
  // v19 always resolves individual blades. Skip the old provisional
  // turn, which assumed the intact set and had a separate rate cap.
  if (resolveLater && strength >= 1e-8)
    return { ...idle, ...command, rawPressure, finPressure: rawPressure }
  if (strength < 1e-8) {
    // Opposing loads generate a roll couple without net translation.
    return {
      ...idle,
      ...command,
      rollDelta,
      rawPressure,
      finPressure: roll || command.deflections ? rawPressure : 0,
    }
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
  flaps?: Flap[],
  passive = false,
  rigid = false,
  hinges?: HingeStep,
  midpointTurn = false,
): Steering {
  if (!command.finPressure) return command
  const speed = norm(relative)
  const { center, offset: cg } = properties
  const pressure = directional ? command.rawPressure : command.finPressure
  const sets =
    rigid || (directional && (config.finIds.length > 1 || flaps))
      ? new Map<string, { pitch: number; yaw: number }>()
      : undefined
  // The arms are fixed to the body, even when the air-relative path differs
  // from the nose direction. Accumulate their first moments separately for
  // the two transverse force components until the common turn limit is known.
  const body = rigid
    ? bodyAxes(prev.direction, config.azimuth, prev.bank, prev.referenceRight)
    : undefined
  let pitchArm = zero(),
    yawArm = zero()
  let pitch = 0,
    yaw = 0,
    loaded = false
  const couple = { pitch: 0, yaw: 0, roll: 0 }
  for (const h of geometry.hinges) {
    if (!geometry.selected(h.fin)) continue
    const side = finSide(h.offset, prev.finReference)
    const pose = hinges?.poses[h.key]
    const normal =
      pressure *
      (hinges?.ratios[h.key] ?? 1) *
      h.projectedArea *
      routedFraction(config, h, command, prev.finReference) *
      (flow?.[h.key]?.efficiency ?? 1)
    if (pose) pose.steering = -normal
    if (normal) loaded = true
    function apply(
      id: string,
      load: number,
      offset: number,
      radius: number,
      sin = h.sin,
      cos = h.cos,
      shift = 0,
    ) {
      // The mixer already reverses the deflection ahead of the CG. Aft
      // blades push the tail opposite to the commanded nose motion.
      const signed = rigid ? -load : side * load
      const p = signed * sin
      const y = signed * cos
      pitch += p
      yaw += y
      if (sets) {
        const set = sets.get(id) ?? { pitch: 0, yaw: 0 }
        set.pitch += p
        set.yaw += y
        sets.set(id, set)
      }
      if (body) {
        const arm = add(
          scale(prev.direction, center - offset),
          add(
            scale(body.pitchAxis, radius * cos + shift * sin - (cg?.down ?? 0)),
            scale(body.yawAxis, -radius * sin + shift * cos - (cg?.right ?? 0)),
          ),
        )
        pitchArm = add(pitchArm, scale(arm, p))
        yawArm = add(yawArm, scale(arm, y))
        return
      }
      // Through v13 a separate steering couple turned the nose.
      const lever = prev.finReference === undefined ? Math.abs(offset - center) : offset - center
      couple.pitch += load * h.sin * lever
      couple.yaw += load * h.cos * lever
      const rollArm = cg ? radius + cg.right * h.sin - cg.down * h.cos : radius
      couple.roll += load * rollArm
    }
    apply(h.fin.id, normal, h.offset - (pose?.forward ?? 0), h.radius, h.sin, h.cos, pose?.normal)
    // A trailing edge also loads its stationary panel. Use the achieved
    // deflection and remaining effectiveness of this particular blade.
    const pair = flaps?.find((f) => f.moving === h.fin)
    if (pair && normal) {
      const { fixed, share } = pair
      const n = fixed.fin.count
      const index = Math.round(((h.angle - fixed.fin.rotation) * n) / (2 * Math.PI))
      // A matched stationary blade may itself have stalled or detached.
      let effectiveness = 1
      if (passive && flow) {
        const state = flow[finKey(fixed.fin.id, (((index % n) + n) % n) + 1)]
        if (state)
          effectiveness = state.detached && (state.detachedAt ?? 0) <= prev.time ? 0 : state.efficiency
      }
      if (!effectiveness) continue
      const load = normal * share * effectiveness
      if (rigid) {
        const angle = fixed.fin.rotation + (index * 2 * Math.PI) / n
        apply(fixed.fin.id, load, fixed.offset, fixed.radius, Math.sin(angle), Math.cos(angle))
      } else apply(fixed.fin.id, load, fixed.offset, fixed.radius)
    }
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
    if (midpointTurn) {
      // Rotate the air-relative velocity about the interval midpoint.
      // The normal load does no work, even on a long turn. This replaces
      // the fixed 90°/s cap in the older playback equations.
      const half = (dt * lateral) / (2 * mass * speed)
      factor = 1 / (1 + half * half)
    } else if (directional) {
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
  // Rationalize (axialSpeed - speed) to avoid cancellation on tiny turns.
  // Share the small axial contribution in proportion to each component of
  // the resultant. The same linear map applies to every set and its moment.
  const axial = !turn
    ? 0
    : midpointTurn
      ? -(dt * factor) / (2 * mass * speed)
      : -(dt * factor ** 2) / (mass * (axialSpeed + speed))
  function project(p: number, y: number) {
    const along = axial * (pitch * p + yaw * y)
    return add(scale(tangent(p, y), factor), scale(forward, along))
  }
  let velocity: Vec, force: Vec
  if (body) {
    force = turn ? project(pitch, yaw) : zero()
    velocity = turn ? add(relative, scale(force, dt / mass)) : relative
    // Sum r × F using the resolved world forces, including their axial
    // shares. Opposite forces can cancel in translation while producing spin.
    const pForce = project(1, 0)
    const yForce = project(0, 1)
    const moment = add(cross(pitchArm, pForce), cross(yawArm, yForce))
    if (hinges) {
      // The same force as the body receives, projected onto dr/dδ.
      // Exclude any fixed panel sharing lift with the movable trailing edge.
      for (const h of geometry.hinges) {
        const pose = hinges.poses[h.key]
        if (!pose?.steering) continue
        const force = add(scale(pForce, h.sin), scale(yForce, h.cos))
        const transverse = dot(force, body.pitchAxis) * h.sin + dot(force, body.yawAxis) * h.cos
        pose.steering *= pose.dNormal * transverse + pose.dForward * dot(force, prev.direction)
      }
    }
    couple.pitch = -dot(moment, body.yawAxis)
    couple.yaw = dot(moment, body.pitchAxis)
    couple.roll = dot(moment, prev.direction)
  } else {
    velocity = !turn
      ? relative
      : add(scale(forward, axialSpeed), scale(tangent(pitch, yaw), transverse / lateral))
    force = scale(sub(velocity, relative), mass / dt)
  }
  let steeringBySet: Map<string, Vec> | undefined
  if (sets) {
    steeringBySet = new Map()
    for (const [id, set] of sets) steeringBySet.set(id, project(set.pitch, set.yaw))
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
