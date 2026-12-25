import { sampleTime } from '../physics/clock.ts'
import { add, scale, sub } from '../physics/vector.ts'
import type { Frame, Rocket, Vec } from '../types.ts'
import { balloonHeight, targetPosition, type Target } from './models.ts'

export type Contact = { time: number; index: number }

// Shared with the rendered envelope. Radius and height from the balloon's
// center, in world meters, starting at the mouth.
export const balloonProfile = [
  [1.28, -6.1],
  [1.31, -5.72],
  [1.52, -5.35],
  [2.22, -4.28],
  [3.38, -2.85],
  [4.62, -1.28],
  [5.64, 0.23],
  [6.35, 1.76],
  [6.68, 3.15],
  [6.65, 4.48],
  [6.33, 5.84],
  [5.77, 7],
  [4.95, 8.05],
  [3.93, 8.9],
  [2.77, 9.49],
  [1.61, 9.86],
  [0.81, 9.98],
  [0, balloonHeight / 2],
] as const

type Profile = ReadonlyArray<readonly [number, number]>

// The gap between the envelope, burner and basket stays open.
const profiles: Profile[] = [
  balloonProfile,
  [
    [0.34, -7.505],
    [0.48, -7.135],
  ],
  [
    [0.96, -10],
    [0.96, -9.88],
    [1.08, -8.815],
    [1.14, -8.81],
    [1.14, -8.62],
  ],
]

// In the balloon's moving frame each body point traces a segment. Clip it
// to each height band. Within a band the radius changes linearly, so the
// squared radial distance minus squared radius is a quadratic in time.
function crosses(a: Vec, b: Vec, padding: number, profile: Profile): boolean {
  if (a.y > b.y) return crosses(b, a, padding, profile)
  const { x: dx, y: dy, z: dz } = sub(b, a)
  for (let i = 1; i < profile.length; i++) {
    const [r0, y0] = profile[i - 1]
    const [r1, y1] = profile[i]
    if (b.y < y0) break
    if (a.y > y1) continue
    const start = dy ? Math.max(0, (y0 - a.y) / dy) : 0
    const end = dy ? Math.min(1, (y1 - a.y) / dy) : 1
    const slope = (r1 - r0) / (y1 - y0)
    const radius = r0 + (a.y - y0) * slope + padding
    const dr = slope * dy
    const inside = (t: number) => (a.x + dx * t) ** 2 + (a.z + dz * t) ** 2 <= (radius + dr * t) ** 2
    if (inside(start) || inside(end)) return true
    const curve = dx * dx + dz * dz - dr * dr
    if (curve > 0) {
      const t = (radius * dr - a.x * dx - a.z * dz) / curve
      if (t > start && t < end && inside(t)) return true
    }
  }
  return false
}

type Sample = Pick<Frame, 'position' | 'direction' | 'time' | 'contactTime'>

export function touchesBalloon(rocket: Rocket, target: Target, previous: Sample, current: Sample) {
  // Both positions in the sweep must refer to the same instant, including
  // a touchdown partway through the final recorder tick.
  const a = sub(previous.position, targetPosition(target, sampleTime(previous)))
  const b = sub(current.position, targetPosition(target, sampleTime(current)))
  const radius = rocket.diameter / 2
  const reach = balloonHeight / 2 + rocket.length + radius
  for (const axis of ['x', 'y', 'z'] as const) {
    if (Math.min(a[axis], b[axis]) > reach || Math.max(a[axis], b[axis]) < -reach) return false
  }

  // Use model dimensions even when a distant rocket is magnified for display.
  // Sweep from the nose back to the tail, including long, sideways passages.
  const count = Math.max(1, Math.ceil(rocket.length / 0.1))
  for (let i = count; i >= 0; i--) {
    const distance = rocket.length * (i / count)
    const from = add(a, scale(previous.direction, distance))
    const to = add(b, scale(current.direction, distance))
    const padding = rocket.noseLength
      ? radius * Math.min(1, (rocket.length - distance) / rocket.noseLength)
      : radius
    for (const profile of profiles) if (crosses(from, to, padding, profile)) return true
  }
  return false
}
