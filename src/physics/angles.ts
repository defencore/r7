import type { AngleTarget, FinAxes, Vec } from '../types.ts'
import { mix } from './fins.ts'
import { add, bodyAxes, dot, scale, transportRight, unit } from './vector.ts'

const rad = Math.PI / 180
export const angleSteps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600]

function wrap(degrees: number) {
  return (((degrees % 360) + 540) % 360) - 180
}

export function angleReadings({ direction: d, bank }: Pick<AngleTarget, 'direction' | 'bank'>) {
  const horizontal = Math.hypot(d.x, d.z)
  return {
    pitch: Math.atan2(d.y, horizontal) / rad,
    heading: horizontal < 1e-10 ? null : (Math.atan2(d.x, -d.z) / rad + 360) % 360,
    roll: wrap(bank),
  }
}

export function directionError(a: Vec, b: Vec) {
  return Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) / rad
}

// Step the requested orientation, never the current flight sample. The right
// vector stays continuous through vertical, where compass heading is undefined.
export function nudgeAngle(aim: AngleTarget, axis: keyof FinAxes, sign: -1 | 1): AngleTarget {
  const degrees = (sign * aim.stepMinutes) / 60
  if (axis === 'roll') return { ...aim, bank: wrap(aim.bank + degrees) }
  const { direction, referenceRight, bank } = aim
  const { pitchAxis, yawAxis } = bodyAxes(direction, 0, bank, referenceRight)
  const tangent = axis === 'pitch' ? pitchAxis : yawAxis
  const next = unit(
    add(scale(direction, Math.cos(degrees * rad)), scale(tangent, Math.sin(degrees * rad))),
    direction,
  )
  return { ...aim, direction: next, referenceRight: transportRight(referenceRight, direction, next) }
}

// Use the simulator's existing steering response for a direction instead
// of a waypoint. The simulated hinges and airframe still have to follow it.
export function angleRequest(
  aim: AngleTarget,
  bank: number,
  forward: Vec,
  pitchAxis: Vec,
  yawAxis: Vec,
) {
  const pitch = dot(aim.direction, pitchAxis)
  const yaw = dot(aim.direction, yawAxis)
  const lateral = Math.hypot(pitch, yaw)
  const behind = dot(aim.direction, forward) < 0
  // Continue turning past a right angle. At the exact antipode either
  // half-turn is valid, so consistently choose the positive yaw direction.
  const gain = behind && lateral > 1e-10 ? 1 / lateral : 4
  return mix({
    pitch: pitch * gain,
    yaw: behind && lateral <= 1e-10 ? 1 : yaw * gain,
    roll: 4 * wrap(aim.bank - bank) * rad,
    power: 1,
  })
}
