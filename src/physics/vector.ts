import type { Vec } from '../types.ts'

export const zero = (): Vec => ({ x: 0, y: 0, z: 0 })
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
export const scale = (a: Vec, k: number): Vec => ({ x: k * a.x, y: k * a.y, z: k * a.z })
export const sub = (a: Vec, b: Vec): Vec => add(a, scale(b, -1))
export const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z
export const norm = (a: Vec) => Math.sqrt(dot(a, a))
export const cross = (a: Vec, b: Vec): Vec => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
})
export function unit(a: Vec, fallback: Vec) {
  const length = norm(a)
  return length > 1e-10 ? scale(a, 1 / length) : fallback
}

export function bearing(azimuth: number, elevation = 0): Vec {
  const az = (azimuth * Math.PI) / 180
  const el = (elevation * Math.PI) / 180
  return { x: Math.sin(az) * Math.cos(el), y: Math.sin(el), z: -Math.cos(az) * Math.cos(el) }
}

// Parallel transport along the shortest arc from the previous nose to the new
// one. There is no preferred world axis that can flip under a sideways turn.
// For an exact reversal choose the current right axis as the hinge.
export function transportRight(right: Vec, from: Vec, to: Vec): Vec {
  if (from === to) return right
  const denominator = 1 + dot(from, to)
  const next =
    denominator > 1e-8 ? sub(right, scale(add(from, to), dot(right, to) / denominator)) : right
  return unit(sub(next, scale(to, dot(next, to))), right)
}

// Prevent a one-frame reversal at apogee or when the parachute opens.
export function turnTowards(from: Vec, to: Vec, right: Vec, limit: number): Vec {
  const cosine = dot(from, to)
  if (cosine >= Math.cos(limit)) return to
  const tangent = unit(sub(to, scale(from, cosine)), cross(from, right))
  return unit(add(scale(from, Math.cos(limit)), scale(tangent, Math.sin(limit))), from)
}

// The launch bearing initializes right and reproduces older steering samples.
// Positive pitch commands the nose down, positive yaw commands it right.
export function bodyAxes(forward: Vec, azimuth: number, bankDegrees: number, referenceRight?: Vec) {
  const side = referenceRight ?? bearing(azimuth + 90)
  const down = unit(cross(forward, side), bearing(azimuth))
  const right = cross(down, forward)
  const bank = (bankDegrees * Math.PI) / 180
  return {
    pitchAxis: add(scale(down, Math.cos(bank)), scale(right, -Math.sin(bank))),
    yawAxis: add(scale(right, Math.cos(bank)), scale(down, Math.sin(bank))),
  }
}
