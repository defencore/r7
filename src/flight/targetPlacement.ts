import type { Target } from './models.ts'
import { bearing } from '../physics/vector.ts'

type Position = Pick<Target, 'east' | 'north'>
export const offsetLimit = 10000

// Azimuth describes where the balloon starts, independent of its motion.
export function polarPosition({ east, north }: Position, fallbackAzimuth = 0) {
  const radius = Math.hypot(east, north)
  const azimuth = radius ? ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360 : fallbackAzimuth
  return { radius, azimuth }
}

// Keep the same square placement area as the East and North fields.
export function maxRadius(azimuth: number) {
  const { x, z } = bearing(azimuth)
  return offsetLimit / Math.max(Math.abs(x), Math.abs(z))
}

export function offsets(radius: number, azimuth: number): Position {
  const { x, z } = bearing(azimuth)
  const r = Math.max(0, Math.min(radius, maxRadius(azimuth)))
  const component = (v: number) => (Math.abs(v) < 1e-12 ? 0 : v * r)
  return { east: component(x), north: component(-z) }
}

export function directDistance(
  { east, north, altitude }: Position & Pick<Target, 'altitude'>,
  launchHeight: number,
) {
  return Math.hypot(east, north, altitude - launchHeight)
}

export function radiusAtDistance(distance: number, heightDifference: number) {
  return Math.sqrt(Math.max(0, distance ** 2 - heightDifference ** 2))
}
