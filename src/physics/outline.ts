import type { Fins, Rocket } from '../types.ts'

// One meridian for rendering and ground contact, from the shoulder to tip.
const profiles = new WeakMap<Rocket, [number, number][]>()
export function noseProfile(rocket: Rocket) {
  const cached = profiles.get(rocket)
  if (cached) return cached
  const length = noseLength(rocket)
  const radius = rocket.diameter / 2
  const profile: [number, number][] = []
  const kind = rocket.noseShape.toLowerCase()
  for (let step = 0; step <= 32 && length > 0; step++) {
    const t = step / 32
    let r: number
    if (kind.includes('conic')) r = 1 - t
    else if (kind.includes('ellip')) r = Math.sqrt(1 - t * t)
    else if (kind.includes('power')) r = Math.sqrt(1 - t)
    else if (kind.includes('haack')) {
      const theta = Math.acos(2 * t - 1)
      r = Math.sqrt((theta - Math.sin(2 * theta) / 2) / Math.PI)
    } else {
      const rho = (length * length + radius * radius) / (2 * radius)
      r = (Math.sqrt(Math.max(0, rho * rho - (length * t) ** 2)) + radius - rho) / radius
    }
    profile.push([Math.max(0, r) * radius, length * t])
  }
  profiles.set(rocket, profile)
  return profile
}

export const noseLength = (rocket: Rocket) =>
  Math.max(0, Math.min(rocket.noseLength, rocket.length * 0.98))

export function hingePercent(fin: Fins, percentages?: Record<string, number>) {
  return clampPercent(percentages?.[fin.id])
}

function clampPercent(value?: number) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 47
}

// The outline can extend forward of the root on a swept, imported fin.
export function hingePosition(fin: Fins, percent?: number) {
  const aft = fin.points.map(([x]) => x)
  const last = Math.max(...aft)
  // Old recordings measured from the root origin, even on a forward sweep.
  if (percent === undefined) return last * 0.47
  const first = Math.min(...aft)
  return first + (last - first) * (clampPercent(percent) / 100)
}
