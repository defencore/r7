import type { Frame, Vec } from '../types.ts'
import type { airframe } from './airframe.ts'
import { add, bodyAxes, dot, scale, zero } from './vector.ts'

// Apply the existing passive fin response to translation as well as rotation.
// Solve both transverse speeds implicitly so even a very light body cannot
// overshoot the local air velocity in one step. Each panel contributes once.
export function crossflow(
  geometry: ReturnType<typeof airframe>,
  prev: Frame,
  relative: Vec,
  slope: number,
  mass: number,
  dt: number,
): Frame['crossflow'] {
  if (!geometry.dragArea || !slope || !geometry.stations.length) return
  const { pitchAxis, yawAxis } = bodyAxes(prev.direction, 0, prev.bank, prev.referenceRight)
  let down = dot(relative, pitchAxis)
  let right = dot(relative, yawAxis)
  const factor = (dt * slope) / mass
  let induced = false

  let pitch = 0,
    yaw = 0,
    cross = 0
  for (const station of geometry.stations) {
    pitch += station.pitchArea
    yaw += station.yawArea
    cross += station.crossArea
    // The wake is a per-blade offset to the local flow, held constant
    // during this solve. Opposing loads can cancel yet still drive roll.
    if (station.wakePitch || station.wakeYaw || station.wakeRoll) {
      induced = true
      down -= factor * station.wakePitch
      right -= factor * station.wakeYaw
    }
  }
  if (!induced && Math.abs(down) + Math.abs(right) < 1e-12) return
  const a = 1 + factor * pitch
  const b = factor * cross
  const d = 1 + factor * yaw
  const det = 1 + factor * (pitch + yaw) + factor ** 2 * Math.max(0, pitch * yaw - cross ** 2)
  const p = (-slope * (d * down - b * right)) / det
  const y = (-slope * (a * right - b * down)) / det
  let force = zero()
  const bySet = geometry.stations.map((s) => {
    const load = add(
      scale(pitchAxis, s.pitchArea * p + s.crossArea * y - slope * s.wakePitch),
      scale(yawAxis, s.yawArea * y + s.crossArea * p - slope * s.wakeYaw),
    )
    force = add(force, load)
    return load
  })
  return { force, bySet }
}
