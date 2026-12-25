import type { Config, FinAxes, FinFlowMap, Fins, Part, Rocket } from '../types.ts'
import { remainingBody } from './airflow.ts'
import { finKey } from './fins.ts'
import { motorProfile } from './motor.ts'

// Integrate a uniform, thin fin in its own (aft, outward) coordinates. The
// signed area divides both first and second moments, so winding is immaterial.
function planformMoments(fin: Fins) {
  let twiceArea = 0,
    x = 0,
    y = 0,
    xx = 0,
    yy = 0,
    xy = 0
  for (let i = 0; i < fin.points.length; i++) {
    const [a, b] = fin.points[i]
    const [c, d] = fin.points[(i + 1) % fin.points.length]
    const cross = a * d - c * b
    twiceArea += cross
    x += (a + c) * cross
    y += (b + d) * cross
    xx += (a * a + a * c + c * c) * cross
    yy += (b * b + b * d + d * d) * cross
    xy += (2 * a * b + a * d + c * b + 2 * c * d) * cross
  }
  if (Math.abs(twiceArea) < 1e-15) {
    // A collapsed outline can still have an explicit mass in an imported file.
    const chord = fin.points.at(-1)?.[0] ?? 0
    return { x: chord / 2, y: 0, varX: chord ** 2 / 12, varY: 0, covXY: 0 }
  }
  x /= 3 * twiceArea
  y /= 3 * twiceArea
  return {
    x,
    y,
    varX: Math.max(0, xx / (6 * twiceArea) - x * x),
    varY: Math.max(0, yy / (6 * twiceArea) - y * y),
    covXY: xy / (12 * twiceArea) - x * y,
  }
}

const outlines = new WeakMap<Fins, ReturnType<typeof planformMoments>>()

function outline(fin: Fins) {
  let moments = outlines.get(fin)
  if (!moments) {
    moments = planformMoments(fin)
    outlines.set(fin, moments)
  }
  return moments
}

export function finCenter(rocket: Rocket, fin: Fins) {
  const { x, y, varY } = outline(fin)
  return { offset: fin.offset + x, radius: rocket.diameter / 2 + y, radialVariance: varY }
}

// Each component contributes its axial center, axial variance and mean
// squared radius. Rotational symmetry assigns half of E[r²] to each transverse
// axis, averaging the azimuth of sparse or asymmetric fin sets.
export function partSection(rocket: Rocket, part: Part, fin?: Fins) {
  const r = rocket.diameter / 2
  const { offset, length } = part
  if (fin) {
    const center = finCenter(rocket, fin)
    const { varX, varY } = outline(fin)
    return { center: center.offset, variance: varX, radial: center.radius ** 2 + varY }
  }
  if (part.type === 'nosecone') {
    // Thin conical shell. Surface mass per unit length grows linearly from the tip.
    return { center: offset + (2 * length) / 3, variance: length ** 2 / 18, radial: r ** 2 / 2 }
  }
  // Part records omit wall thickness and individual radii. Approximate body
  // tubes as thin shells and the remaining components as solid cylinders.
  return {
    center: offset + length / 2,
    variance: length ** 2 / 12,
    radial: part.type === 'bodytube' ? r ** 2 : r ** 2 / 2,
  }
}

function dryProperties(rocket: Rocket) {
  const fins = new Map(rocket.fins.map((fin) => [fin.id, fin]))
  const parts = rocket.parts
    .filter((part) => part.mass > 0)
    .map((part) => ({ ...partSection(rocket, part, fins.get(part.id)), mass: part.mass }))
  if (!parts.length) {
    parts.push({
      center: rocket.length / 2,
      variance: rocket.length ** 2 / 12,
      radial: rocket.diameter ** 2 / 8,
      mass: 1,
    })
  }
  const mass = parts.reduce((sum, p) => sum + p.mass, 0)
  const center = parts.reduce((sum, p) => sum + p.mass * p.center, 0) / mass
  let transverse = 0,
    roll = 0
  for (const p of parts) {
    // Part mass already covers all members of a fin set. Preserve the
    // configured dry mass even if the component weights are only relative.
    const weight = (p.mass / mass) * rocket.dryMass
    roll += weight * p.radial
    transverse += weight * (p.variance + p.radial / 2 + (p.center - center) ** 2)
  }
  return { center, transverse, roll }
}

const dryCache = new WeakMap<Rocket, ReturnType<typeof dryProperties>>()

// Motor centers are measured from the motor's front in imported profiles.
// Both inertia and attachment kinematics use the same station from the nose.
export function motorCenter(rocket: Rocket, motor: Config['motor'], time: number) {
  const aft = rocket.motorMountEnd ?? rocket.length
  const fromAft = motor.cgSamples ? motor.length - motorProfile(motor).centerAt(time) : motor.length / 2
  return aft - fromAft
}

// Center in meters aft from the nose, principal inertias in kg·m². Only
// the aft motor cylinder changes mass during flight. The last transverse
// term combines both parallel-axis shifts to the new common mass center.
export function massProperties(
  { rocket, motor }: Config,
  mass: number,
  time = 0,
): { center: number; inertia: FinAxes } {
  let dry = dryCache.get(rocket)
  if (!dry) {
    dry = dryProperties(rocket)
    dryCache.set(rocket, dry)
  }
  const remaining = Math.max(0, mass - rocket.dryMass)
  const fraction = remaining / (rocket.dryMass + remaining || 1)
  const separation = motorCenter(rocket, motor, time) - dry.center
  const center = dry.center + fraction * separation
  const motorRoll = (remaining * motor.diameter ** 2) / 8
  const roll = dry.roll + motorRoll
  const transverse =
    dry.transverse +
    (remaining * motor.length ** 2) / 12 +
    motorRoll / 2 +
    rocket.dryMass * fraction * separation ** 2
  const pitch = Math.max(1e-12, transverse)
  return { center, inertia: { pitch, yaw: pitch, roll: Math.max(1e-12, roll) } }
}

// massProperties already includes the surviving mass and full axial and
// radial second moments. Recover the azimuthal information that its equal
// pitch/yaw split omits. These dry moments are about the nose and stay
// constant as the motor burns.
function bladeMoments(original: Rocket, body: Rocket, flow?: FinFlowMap) {
  const total = original.parts.reduce((sum, p) => sum + Math.max(0, p.mass), 0)
  const moments = { right: 0, down: 0, bias: 0, pitchYaw: 0, pitchRoll: 0, yawRoll: 0 }
  if (!total) return moments
  for (const fin of original.fins) {
    const part = original.parts.findIndex((p) => p.id === fin.id)
    if (part < 0 || !body.parts[part].mass) continue
    const setMass = original.parts[part].mass
    if (fin.count >= 3 && setMass === body.parts[part].mass) continue
    const bladeMass = (original.dryMass * setMass) / (total * fin.count)
    const { offset, radius } = finCenter(original, fin)
    const { varY, covXY } = outline(fin)
    const radial = bladeMass * (radius ** 2 + varY)
    const mixed = bladeMass * (offset * radius + covXY)
    let s = 0,
      c = 0,
      sc = 0,
      bias = 0
    for (let i = 0; i < fin.count; i++) {
      if (flow?.[finKey(fin.id, i + 1)]?.detached) continue
      const angle = fin.rotation + (i * 2 * Math.PI) / fin.count
      const sin = Math.sin(angle)
      const cos = Math.cos(angle)
      s += sin
      c += cos
      sc += sin * cos
      bias += cos * cos - 0.5
    }
    // Opposite blades cancel exactly. Do not seed spin with trig roundoff.
    const clean = (sum: number) => (Math.abs(sum) < 1e-12 ? 0 : sum)
    moments.right -= bladeMass * radius * clean(s)
    moments.down += bladeMass * radius * clean(c)
    moments.bias += radial * clean(bias)
    // In the rate basis (-right, down, forward), a blade point is
    // (r sin θ, r cos θ, -x). Tensor entries are -∫xᵢxⱼ dm.
    moments.pitchYaw -= radial * clean(sc)
    moments.pitchRoll += mixed * clean(s)
    moments.yawRoll += mixed * clean(c)
  }
  return moments
}

const bladeCache = new WeakMap<Rocket, ReturnType<typeof bladeMoments>>()

// Pass the original configuration, interval mass and flow at the start of
// the interval. Detached blades are absent from that mass already.
export function massProperties3D(config: Config, mass: number, flow?: FinFlowMap, time = 0) {
  const body = remainingBody(config.rocket, flow)
  const { center, inertia } = massProperties(
    body === config.rocket ? config : { ...config, rocket: body },
    mass,
    time,
  )
  let m = bladeCache.get(body)
  if (!m) {
    m = bladeMoments(config.rocket, body, flow)
    bladeCache.set(body, m)
  }
  // Shift from the body centerline to the common 3D mass center, including
  // the current motor mass. The on-axis reference already uses this axial CG.
  const right = m.right / (mass || 1)
  const down = m.down / (mass || 1)
  return {
    center,
    offset: { right, down },
    inertia: {
      pitch: Math.max(1e-12, inertia.pitch + m.bias - down * m.down),
      yaw: Math.max(1e-12, inertia.yaw - m.bias - right * m.right),
      roll: Math.max(1e-12, inertia.roll - down * m.down - right * m.right),
    },
    products: {
      pitchYaw: m.pitchYaw - right * m.down,
      pitchRoll: m.pitchRoll + center * m.right,
      yawRoll: m.yawRoll - center * m.down,
    },
  }
}
