import type { Config, FinAxes, FinFlowMap, Servo, ServoState } from '../types.ts'
import type { airframe } from './airframe.ts'
import { finFraction, finSide, type Command } from './fins.ts'

// Illustrative simulator settings, independent of any hardware profile.
export const defaultServo: Servo = { model: 'rate', speed: 180, delayMs: 50 }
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
): Motion {
  const { model, speed, delayMs } = config.servo
  if (model === 'instant') return request
  const { pitch, yaw, roll, power } = request
  const prior = previous.servo
  const target = prior && same(prior.target, request) ? prior.target : { pitch, yaw, roll }
  const servo: ServoState = { target }
  let drive = target
  if (!bypassDelay && model === 'delay' && delayMs > 0) {
    const ticks = Math.round(delayMs / (1000 * dt))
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

  // Move all axes together. The hinge with the furthest travel sets the
  // shared step, so combining roll and pitch cannot exceed the rate limit.
  if (same(previous, drive)) return { ...drive, power, servo }
  let travel = 0
  for (const { fin, angle, key, offset } of geometry.hinges) {
    if (!geometry.selected(fin) || previous.finFlow?.[key]?.detached) continue
    const side = finSide(offset, previous.finReference)
    const delta = finFraction(angle, drive, side) - finFraction(angle, previous, side)
    travel = Math.max(travel, Math.abs(delta) * config.finLimit)
  }
  if (travel <= speed * dt + 1e-12) return { ...drive, power, servo }
  const fraction = (speed * dt) / travel
  return {
    pitch: previous.pitch + (drive.pitch - previous.pitch) * fraction,
    yaw: previous.yaw + (drive.yaw - previous.yaw) * fraction,
    roll: previous.roll + (drive.roll - previous.roll) * fraction,
    power,
    servo,
  }
}
