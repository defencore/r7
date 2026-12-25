import type { FinAxes, RotationState, Vec } from '../types.ts'
import { add, cross, dot, scale, sub } from './vector.ts'
import { CURRENT_PHYSICS } from './versions.ts'

type Properties = Required<Pick<RotationState, 'center' | 'offset' | 'inertia' | 'products'>>
export type Damping = { transverse: number; yaw?: number; cross?: number; roll: number }

const vector = ({ pitch: x, yaw: y, roll: z }: FinAxes): Vec => ({ x, y, z })
const axes = ({ x: pitch, y: yaw, z: roll }: Vec): FinAxes => ({ pitch, yaw, roll })

// In the midpoint Euler equation the body momentum turns by the inverse
// Cayley rotation of the pose. Scale only that transport term so the twist
// is exactly roll * dt: 2 atan(f * h) = 2 h. External impulses still use dt.
export function gyroFactor(roll: number, dt: number) {
  const h = roll * dt * 0.5
  return h ? Math.tan(h) / h : 1
}

// Solve (S + [g]×) v = rhs by columns. The symmetric part S is inertia
// plus backward damping, so adding this skew matrix preserves invertibility.
function solve(a: Vec, b: Vec, c: Vec, g: Vec, rhs: Vec): Vec {
  const p = { x: a.x, y: a.y + g.z, z: a.z - g.y }
  const y = { x: b.x - g.z, y: b.y, z: b.z + g.x }
  const r = { x: c.x + g.y, y: c.y - g.x, z: c.z }
  const row = cross(y, r)
  const determinant = dot(p, row)
  return {
    x: dot(row, rhs) / determinant,
    y: dot(cross(r, p), rhs) / determinant,
    z: dot(cross(p, y), rhs) / determinant,
  }
}

// The pitch, yaw, roll basis is left-handed. In these coordinates Euler's
// equation is I Δω/dt = τ - D ω₁ + m × (I m), with m = (ω₀ + ω₁)/2.
// The midpoint term conserves both energy and |Iω| in free rotation.
export function integrateTensorRates(
  properties: Properties,
  old: FinAxes,
  applied: FinAxes,
  damping: Damping,
  dt: number,
  physicsVersion: number = CURRENT_PHYSICS,
): RotationState {
  const rigid = physicsVersion >= 14
  const { pitch, yaw, roll } = properties.inertia
  const { pitchYaw, pitchRoll, yawRoll } = properties.products
  const inertia = (v: Vec) => ({
    x: pitch * v.x + pitchYaw * v.y + pitchRoll * v.z,
    y: pitchYaw * v.x + yaw * v.y + yawRoll * v.z,
    z: pitchRoll * v.x + yawRoll * v.y + roll * v.z,
  })
  const dp = dt * damping.transverse
  const dy = dt * (damping.yaw ?? damping.transverse)
  const dr = dt * damping.roll
  const dc = dt * (damping.cross ?? 0)
  const a = { x: pitch + dp, y: pitchYaw + dc, z: pitchRoll }
  const b = { x: pitchYaw + dc, y: yaw + dy, z: yawRoll }
  const c = { x: pitchRoll, y: yawRoll, z: roll + dr }
  const start = vector(old)
  const impulse = scale(vector(applied), dt)
  // Subtracting a multiple of m leaves m × (I m) unchanged. Through v14
  // the shift assumed the small principal moment lay along the roll axis.
  // Half the trace is independent of orientation and close to both large
  // moments of a slender body, which keeps the midpoint iteration stable.
  const axial = pitch === yaw && !pitchYaw && !pitchRoll && !yawRoll
  const shift = physicsVersion >= 15 && !axial ? (pitch + yaw + roll) / 2 : (pitch + yaw) / 2
  const legacyImpulse = physicsVersion < 15 ? add(inertia(start), impulse) : undefined
  let end = start
  for (let i = 0; i < 12; i++) {
    const mid = scale(add(start, end), 0.5)
    const factor = rigid ? gyroFactor(mid.z, dt) : 1
    const g = scale(sub(inertia(mid), scale(mid, shift)), (factor * dt) / 2)
    let next: Vec
    if (legacyImpulse) {
      next = solve(a, b, c, g, sub(legacyImpulse, cross(g, start)))
    } else {
      // Solve for the correction to the current estimate. This avoids
      // losing small changes when the principal moments differ widely.
      const damped = {
        x: dp * end.x + dc * end.y,
        y: dy * end.y + dc * end.x,
        z: dr * end.z,
      }
      const residual = sub(sub(impulse, damped), inertia(sub(end, start)))
      const correction = solve(a, b, c, g, sub(residual, scale(cross(g, mid), 2)))
      next = add(end, correction)
    }
    if (physicsVersion < 19) {
      const limit = Math.PI / Math.max(Math.PI, Math.hypot(next.x, next.y))
      next.x *= limit
      next.y *= limit
      next.z = Math.max(-10 * Math.PI, Math.min(10 * Math.PI, next.z))
    }
    const delta = sub(next, end)
    end = next
    if (dot(delta, delta) < 1e-26) break
  }
  // Compute the net moment from the achieved rates so the recorded sample
  // includes damping and any reaction at the simulator's rate limits.
  const mid = scale(add(start, end), 0.5)
  const acceleration = scale(sub(end, start), 1 / dt)
  const gyro = cross(mid, inertia(mid))
  const torque = sub(inertia(acceleration), rigid ? scale(gyro, gyroFactor(mid.z, dt)) : gyro)
  return { ...properties, rate: axes(end), acceleration: axes(acceleration), torque: axes(torque) }
}
