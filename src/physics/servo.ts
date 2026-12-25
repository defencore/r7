import type { Config, FinAxes, FinFlowMap, Frame, Servo, ServoState } from '../types.ts'
import type { airframe } from './airframe.ts'
import { DT } from './clock.ts'
import type { Command } from './fins.ts'
import { controlGroups, driveAxis, routedFraction } from './routing.ts'

// Illustrative simulator settings, independent of any hardware profile.
export const defaultServo: Servo = { model: 'rate', speed: 180, delayMs: 50 }
export function servoTorque(servo: Servo) {
  const torque = servo.stallTorque
  return torque !== undefined && Number.isFinite(torque) && torque > 0 ? torque : 1
}
export const neutral = { pitch: 0, yaw: 0, roll: 0 }
type Motion = Command & { servo?: ServoState; finFlow?: FinFlowMap; finReference?: number }

function same(a: FinAxes, b: FinAxes) {
  return a.pitch === b.pitch && a.yaw === b.yaw && a.roll === b.roll
}

// Use the previous sample, never the wall clock. A delayed short pulse must
// arrive even if the key was released before the first movement.
export function moveFins(
  config: Config,
  geometry: ReturnType<typeof airframe>,
  previous: Motion,
  request: Command,
  dt: number,
  bypassDelay = false,
  moments?: Frame['hingeMoments'],
): Motion {
  const { model, delayMs } = config.servo
  if (model === 'instant') return request
  const { pitch, yaw, roll, power } = request
  const prior = previous.servo
  const target = prior && same(prior.target, request) ? prior.target : { pitch, yaw, roll }
  const servo: ServoState = { target }
  let drive = target
  if (!bypassDelay && model === 'delay' && delayMs > 0) {
    const ticks = Math.round(delayMs / (1000 * DT))
    if (ticks > 0) {
      const queue = prior?.pending ?? []
      const full = queue.length === ticks
      drive = full ? queue[0] : neutral
      // Reuse a settled queue; never edit historical data when stepping a replay.
      servo.pending =
        full && queue.every((item) => item === target)
          ? queue
          : [...(full ? queue.slice(1) : queue), target]
    }
  }

  const reference = unloadedMotion(config, geometry, previous, drive, dt)
  const deflections =
    moments && config.finLimit
      ? trackHinges(config, geometry, previous, reference, drive, moments, dt)
      : undefined
  return { ...reference, power, servo, ...(deflections && { deflections }) }
}

function unloadedMotion(
  config: Config,
  geometry: ReturnType<typeof airframe>,
  previous: Motion,
  drive: FinAxes,
  dt: number,
): FinAxes {
  const { speed } = config.servo
  if (same(previous, drive)) return drive
  // An independent row can reach its target while another row reverses.
  // Within a shared mixer, interpolate together to respect every hinge limit.
  const groups = controlGroups(config)
  const distances = groups && { ...neutral }
  const start = { pitch: previous.pitch, yaw: previous.yaw, roll: previous.roll }
  let travel = 0
  for (const blade of geometry.hinges) {
    if (!geometry.selected(blade.fin) || previous.finFlow?.[blade.key]?.detached) continue
    const delta =
      routedFraction(config, blade, drive, previous.finReference) -
      routedFraction(config, blade, start, previous.finReference)
    const distance = Math.abs(delta) * config.finLimit
    travel = Math.max(travel, distance)
    if (distances) {
      const axis = driveAxis(config, blade)
      if (axis !== 'off') distances[axis] = Math.max(distances[axis], distance)
    }
  }
  if (groups && distances && travel > speed * dt + 1e-12) {
    const result = { ...drive }
    for (const group of groups) {
      const distance = Math.max(...group.map((axis) => distances[axis]))
      if (distance <= speed * dt + 1e-12) continue
      const fraction = (speed * dt) / distance
      for (const axis of group) result[axis] = start[axis] + fraction * (drive[axis] - start[axis])
    }
    return result
  }
  if (travel <= speed * dt + 1e-12) return drive
  const fraction = (speed * dt) / travel
  return {
    pitch: previous.pitch + (drive.pitch - previous.pitch) * fraction,
    yaw: previous.yaw + (drive.yaw - previous.yaw) * fraction,
    roll: previous.roll + (drive.roll - previous.roll) * fraction,
  }
}

// Each hinge follows the mixed, delayed reference independently. The last
// completed sample supplies the aerodynamic load, so contact probes and
// forecasts do not consume another command or integrate the delay twice.
function trackHinges(
  config: Config,
  geometry: ReturnType<typeof airframe>,
  previous: Motion,
  reference: FinAxes,
  drive: FinAxes,
  moments: NonNullable<Frame['hingeMoments']>,
  dt: number,
) {
  const limit = servoTorque(config.servo)
  const step = (config.servo.speed * dt) / config.finLimit
  let deflections: Record<string, number> | undefined
  for (const blade of geometry.hinges) {
    const { fin, key } = blade
    if (!geometry.selected(fin) || previous.finFlow?.[key]?.detached) continue
    const from = routedFraction(config, blade, previous, previous.finReference)
    const nominal = routedFraction(config, blade, reference, previous.finReference)
    // After falling behind, track the delayed target directly. A reversal
    // must not keep driving a stalled blade toward an obsolete reference.
    const goal =
      previous.deflections?.[key] === undefined
        ? nominal
        : routedFraction(config, blade, drive, previous.finReference)
    const delta = goal - from
    // A resisting load reduces travel linearly to stall. Assistance cannot
    // exceed the configured speed. The position brake holds at zero travel.
    const moment = moments[key] ?? 0
    const available = step * Math.max(0, Math.min(1, 1 + (Math.sign(delta) * moment) / limit))
    const achieved = Math.abs(delta) <= available ? goal : from + Math.sign(delta) * available
    if (Math.abs(achieved - nominal) < 1e-12) continue
    deflections ??= {}
    deflections[key] = achieved
  }
  return deflections
}
