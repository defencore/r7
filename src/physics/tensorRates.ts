import type { FinAxes, RotationState, Vec } from '../types.ts'
import { add, cross, dot, scale, sub } from './vector.ts'

type Properties = Required<Pick<RotationState, 'center' | 'offset' | 'inertia' | 'products'>>
type Damping = { transverse: number; yaw?: number; cross?: number; roll: number }

const vector = ({ pitch: x, yaw: y, roll: z }: FinAxes): Vec => ({ x, y, z })
const axes = ({ x: pitch, y: yaw, z: roll }: Vec): FinAxes => ({ pitch, yaw, roll })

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
): RotationState {
  const { pitch, yaw, roll } = properties.inertia
  const { pitchYaw, pitchRoll, yawRoll } = properties.products
  const inertia = (v: Vec) => ({
    x: pitch * v.x + pitchYaw * v.y + pitchRoll * v.z,
    y: pitchYaw * v.x + yaw * v.y + yawRoll * v.z,
    z: pitchRoll * v.x + yawRoll * v.y + roll * v.z,
  })
  const xy = pitchYaw + dt * (damping.cross ?? 0)
  const a = { x: pitch + dt * damping.transverse, y: xy, z: pitchRoll }
  const b = { x: xy, y: yaw + dt * (damping.yaw ?? damping.transverse), z: yawRoll }
  const c = { x: pitchRoll, y: yawRoll, z: roll + dt * damping.roll }
  const start = vector(old)
  const impulse = add(inertia(start), scale(vector(applied), dt))
  const transverse = (pitch + yaw) / 2
  let end = start
  for (let i = 0; i < 12; i++) {
    const mid = scale(add(start, end), 0.5)
    // Subtracting any multiple of m leaves m × (I m) unchanged. With the
    // mean transverse inertia the symmetric case depends on spin alone.
    // Hold this second factor fixed while solving for all three rates.
    const g = scale(sub(inertia(mid), scale(mid, transverse)), dt / 2)
    const next = solve(a, b, c, g, sub(impulse, cross(g, start)))
    const limit = Math.PI / Math.max(Math.PI, Math.hypot(next.x, next.y))
    next.x *= limit
    next.y *= limit
    next.z = Math.max(-10 * Math.PI, Math.min(10 * Math.PI, next.z))
    const delta = sub(next, end)
    end = next
    if (dot(delta, delta) < 1e-26) break
  }
  // Compute the net moment from the achieved rates so the recorded sample
  // includes damping and any reaction at the simulator's rate limits.
  const mid = scale(add(start, end), 0.5)
  const acceleration = scale(sub(end, start), 1 / dt)
  const torque = sub(inertia(acceleration), cross(mid, inertia(mid)))
  return { ...properties, rate: axes(end), acceleration: axes(acceleration), torque: axes(torque) }
}
