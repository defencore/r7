import type { Config, FinAxes, Frame, RotationState, Vec } from '../types.ts'
import type { airframe } from './airframe.ts'
import type { massProperties, massProperties3D } from './inertia.ts'
import { type Damping, gyroFactor, integrateTensorRates } from './tensorRates.ts'
import { finSide } from './fins.ts'
import { add, bodyAxes, dot, norm, scale, transportRight, unit } from './vector.ts'
import { CURRENT_PHYSICS } from './versions.ts'

type Geometry = ReturnType<typeof airframe>
type MassProperties = ReturnType<typeof massProperties> | ReturnType<typeof massProperties3D>
const stationary = (): FinAxes => ({ pitch: 0, yaw: 0, roll: 0 })

export function atRest(properties: MassProperties): RotationState {
  return { ...properties, torque: stationary(), rate: stationary(), acceleration: stationary() }
}

// Euler's equations for an axially symmetric body. Positive pitch (nose
// down), yaw (right) and roll (clockwise) rotate around -right, down and
// forward respectively. The first axis reversal sets the gyro signs.
// Treat inertia as constant over this interval. Exhaust leaves with its local
// spin, so changing the mass alone does not spin the remainder up.
export function integrateRates(
  properties: MassProperties,
  old: FinAxes,
  applied: FinAxes,
  damping: Damping,
  dt: number,
  physicsVersion: number = CURRENT_PHYSICS,
): RotationState {
  if ('products' in properties) {
    const { pitchYaw, pitchRoll, yawRoll } = properties.products
    if (pitchYaw || pitchRoll || yawRoll || properties.inertia.pitch !== properties.inertia.yaw) {
      return integrateTensorRates(properties, old, applied, damping, dt, physicsVersion)
    }
  }
  const { pitch: transverse, roll: axial } = properties.inertia
  // Backward damping remains dissipative even for a very light airframe.
  const spin = (axial * old.roll + dt * applied.roll) / (axial + dt * damping.roll)
  const roll = physicsVersion >= 19 ? spin : Math.max(-10 * Math.PI, Math.min(10 * Math.PI, spin))
  const midRoll = (old.roll + roll) * 0.5
  const gyro = (transverse - axial) * midRoll * (physicsVersion >= 14 ? gyroFactor(midRoll, dt) : 1)
  // A midpoint solve couples the two transverse axes without introducing
  // energy through gyroscopic precession when torque and damping are zero.
  const a = transverse + dt * damping.transverse
  const b = 0.5 * dt * gyro
  const p = transverse * old.pitch + dt * applied.pitch - b * old.yaw
  const y = transverse * old.yaw + dt * applied.yaw + b * old.pitch
  // An oblique pair damps a combination of pitch and yaw. Solve both
  // components together. The gyro term is antisymmetric, damping symmetric.
  const d = transverse + dt * (damping.yaw ?? damping.transverse)
  const c = dt * (damping.cross ?? 0)
  const determinant = a * d + b * b - c * c
  const pitch = (d * p - (b + c) * y) / determinant
  const yaw = (a * y + (b - c) * p) / determinant
  // Earlier recordings constrained the nose to 180°/s and roll to 5 rev/s.
  const limit = physicsVersion >= 19 ? 1 : Math.PI / Math.max(Math.PI, Math.hypot(pitch, yaw))
  const rate = { pitch: pitch * limit, yaw: yaw * limit, roll }
  const acceleration = {
    pitch: (rate.pitch - old.pitch) / dt,
    yaw: (rate.yaw - old.yaw) / dt,
    roll: (roll - old.roll) / dt,
  }
  // This reproduces the constraint reaction in pre-v19 recordings.
  const torque = {
    pitch: transverse * acceleration.pitch + gyro * (rate.yaw + old.yaw) * 0.5,
    yaw: transverse * acceleration.yaw - gyro * (rate.pitch + old.pitch) * 0.5,
    roll: axial * acceleration.roll,
  }
  return { ...properties, torque, rate, acceleration }
}

// Integrate the swing on the unit sphere, resolving it at the mid-step
// bank. The caller parallel-transports the zero-bank right vector.
type Pose = Pick<Frame, 'direction' | 'bank' | 'referenceRight'>
function rotate(prev: Pose, old: FinAxes, rate: FinAxes, dt: number, rigid: boolean) {
  const bank = prev.bank + ((old.roll + rate.roll) * dt * 90) / Math.PI
  const pitch = (old.pitch + rate.pitch) * dt * 0.5
  const yaw = (old.yaw + rate.yaw) * dt * 0.5
  const swing = Math.hypot(pitch, yaw)
  if (!swing) return { bank, direction: prev.direction, angle: 0 }
  // A single Cayley rotation with the rate solver's factor f has quaternion
  // proportional to (1, f * dt * ωmid / 2). Splitting off the bank leaves
  // tan(swingAngle/2) = swing/2 * f * cos(h), with f*cos(h) = sin(h)/h.
  // This retains the parallel-transported reference even through vertical.
  const h = (old.roll + rate.roll) * dt * 0.25
  const angle = rigid ? 2 * Math.atan(0.5 * swing * (h ? Math.sin(h) / h : 1)) : swing
  const axes = bodyAxes(prev.direction, 0, (prev.bank + bank) / 2, prev.referenceRight)
  const turn = add(scale(axes.pitchAxis, pitch), scale(axes.yawAxis, yaw))
  const direction = unit(
    add(scale(prev.direction, Math.cos(angle)), scale(turn, Math.sin(angle) / swing)),
    prev.direction,
  )
  return { bank, direction, angle }
}

// The recording, forces, servo and events keep their 100 Hz clock. At high
// rates, subdivide only the rigid-body solve and carry the full orientation
// through each substep. Never feed a discarded trial back into the flight.
function integrateAttitude(
  prev: Pose,
  properties: MassProperties,
  old: FinAxes,
  moments: (
    pose: Pose,
    rate: FinAxes,
    interval: number,
  ) => { applied: FinAxes; damping: Damping; rollStiffness: number },
  dt: number,
  version: number,
) {
  const arc = (rate: FinAxes) => dt * Math.hypot(rate.pitch, rate.yaw, rate.roll)
  const maxArc = 0.25
  let steps = Math.max(1, Math.ceil(arc(old) / maxArc))
  // Bound the work in a browser frame. If even the finest trial fails,
  // stop the run at its last valid sample instead of clipping body rates.
  while (steps <= 128) {
    const h = dt / steps
    let pose = prev
    let start = old
    const torque = stationary()
    let sweptAngle = 0
    let i = 0
    for (; i < steps; i++) {
      const { applied, damping, rollStiffness } = moments(pose, start, h)
      // A stiff restoring moment can reverse even a small spin within
      // one sample. Resolve its timescale before the rate itself grows.
      if (rollStiffness * h * h > properties.inertia.roll) break
      const sample = integrateRates(properties, start, applied, damping, h, version)
      const { rate } = sample
      if (!(arc(rate) <= steps * maxArc)) break
      // Compare the moment implied by the solved rates with the applied
      // moment including backward damping. A failed tensor iteration must
      // not show up in the recorder as a fictitious external torque.
      const pitch = applied.pitch - damping.transverse * rate.pitch - (damping.cross ?? 0) * rate.yaw
      const yaw =
        applied.yaw - (damping.yaw ?? damping.transverse) * rate.yaw - (damping.cross ?? 0) * rate.pitch
      const roll = applied.roll - damping.roll * rate.roll
      const error = Math.hypot(
        sample.torque.pitch - pitch,
        sample.torque.yaw - yaw,
        sample.torque.roll - roll,
      )
      if (!(error <= 1e-8 * (1 + Math.hypot(pitch, yaw, roll)))) break
      torque.pitch += pitch / steps
      torque.yaw += yaw / steps
      torque.roll += roll / steps
      const { bank, direction, angle } = rotate(pose, start, rate, h, true)
      const twist = (start.roll + rate.roll) * h * 0.25
      // Swing and twist are orthogonal. Accumulate each small rotation
      // before a complete turn can alias to zero between recorded poses.
      sweptAngle += 2 * Math.atan2(Math.hypot(Math.tan(angle / 2), Math.sin(twist)), Math.cos(twist))
      const referenceRight = transportRight(pose.referenceRight, pose.direction, direction)
      pose = { bank, direction, referenceRight }
      start = rate
    }
    if (i === steps) {
      const acceleration = {
        pitch: (start.pitch - old.pitch) / dt,
        yaw: (start.yaw - old.yaw) / dt,
        roll: (start.roll - old.roll) / dt,
      }
      return {
        ...pose,
        rotation: { ...properties, torque, rate: start, acceleration, substeps: steps, sweptAngle },
      }
    }
    if (steps === 128) break
    steps = Math.min(128, steps * 2)
  }
}

// Only the restoring directions need implicit stabilization. Clamp the two
// principal slopes independently, preserving the orientation of the pair.
function restoringPart(pitch: number, yaw: number, cross: number) {
  if (!cross) return { pitch: Math.max(0, pitch), yaw: Math.max(0, yaw), cross: 0 }
  const mean = (pitch + yaw) / 2
  const radius = Math.hypot((pitch - yaw) / 2, cross)
  if (mean >= radius) return { pitch, yaw, cross }
  if (mean <= -radius) return stationaryMatrix
  const low = mean - radius
  const weight = (mean + radius) / (2 * radius)
  return { pitch: (pitch - low) * weight, yaw: (yaw - low) * weight, cross: cross * weight }
}
const stationaryMatrix = { pitch: 0, yaw: 0, cross: 0 }

export function advanceRotation(
  config: Config,
  prev: Frame,
  geometry: Geometry,
  command: FinAxes & { finPressure: number; couple?: FinAxes },
  relative: Vec,
  rho: number,
  properties: MassProperties,
  drag: Vec,
  canopy: number,
  dt: number,
  directional: boolean,
  thrust: number,
  liftFactor: number,
  flowVelocity: Vec,
  physicsVersion: number,
) {
  if (prev.onGuide || prev.onPad) {
    return {
      rotation: atRest(properties),
      direction: prev.direction,
      bank: prev.bank,
      referenceRight: prev.referenceRight,
    }
  }
  const { center } = properties
  const cg = 'offset' in properties ? properties.offset : undefined
  const x = cg?.right ?? 0
  const y = cg?.down ?? 0
  const { dragArea, dragCenter, stations, selected } = geometry
  const commandMoment = command.couple ? { ...command.couple } : stationary()
  const restoring = { ...stationaryMatrix }
  const rateArea = { ...stationaryMatrix }
  const wake = stationary()
  let rollArea = 0,
    rollPitch = 0,
    rollYaw = 0
  for (const station of stations) {
    const { fin, offset, radius, area } = station
    const aft = offset - center
    // Apply the wake part of the normal load at this ring, including
    // the off-axis roll arm after a loss. Crossflow handles translation.
    wake.pitch += station.wakePitch * aft
    wake.yaw += station.wakeYaw * aft
    wake.roll += station.wakeRoll + x * station.wakePitch - y * station.wakeYaw
    const pitchArea = directional ? station.pitchArea : area
    const yawArea = directional ? station.yawArea : area
    restoring.pitch += pitchArea * aft
    restoring.yaw += yawArea * aft
    rateArea.pitch += pitchArea * aft ** 2
    rateArea.yaw += yawArea * aft ** 2
    if (directional) {
      restoring.cross += station.crossArea * aft
      rateArea.cross += station.crossArea * aft ** 2
      // A blade's normal load has roll arm r + x sin(θ) − y cos(θ).
      // Sum its first and second moments using the surviving projections.
      const sx = x * pitchArea - y * station.crossArea
      const sy = x * station.crossArea - y * yawArea
      rollPitch += station.pitchSum * radius + sx
      rollYaw += station.yawSum * radius + sy
      const shift = 2 * radius * (x * station.pitchSum - y * station.yawSum) + x * sx - y * sy
      if (physicsVersion >= 17) {
        // Spin produces normal airspeed ωr and a further arm r for torque.
        // Integrate r² over the outline. The trace sums the effective
        // projected areas, including reduced lift and missing blades.
        const meanSquare = radius ** 2 + station.radialVariance
        rollArea += Math.max(0, (pitchArea + yawArea) * meanSquare + shift)
      } else {
        rollArea += shift / (fin.count >= 3 ? 2 : 1)
      }
    }
    if (physicsVersion < 17) rollArea += area * radius ** 2
    if (command.couple || !command.finPressure || !selected(fin)) continue

    // R7's effective steering lift acts at the mass center. The additional
    // control couple uses the same achieved normal loads. Fore and aft sets
    // deflect in opposition for the same requested nose motion.
    const load = command.finPressure * area
    const side = finSide(offset, prev.finReference)
    const lever = prev.finReference === undefined ? Math.abs(aft) : side * aft
    if (fin.count >= 3) {
      // Sum the projections over equally spaced blades analytically. Lateral
      // loads cancel in roll. Common roll components add at the fin centroids.
      commandMoment.pitch += load * lever * command.pitch
      commandMoment.yaw += load * lever * command.yaw
      commandMoment.roll += 2 * load * radius * command.roll
    } else {
      const s = Math.sin(fin.rotation),
        c = Math.cos(fin.rotation)
      const projection = command.pitch * s + command.yaw * c
      const lateral = load * (projection + (fin.count === 1 ? side * command.roll : 0))
      commandMoment.pitch += lateral * lever * s
      commandMoment.yaw += lateral * lever * c
      commandMoment.roll += load * radius * (command.roll + (fin.count === 1 ? side * projection : 0))
    }
  }

  // Reproject the sampled flow and drag for each intermediate pose.
  // Freezing these arms during a rapid tumble can apply a restoring
  // moment well past its zero crossing and excite spurious oscillations.
  function moments(pose: Pose, old: FinAxes, dt: number) {
    const { pitchAxis, yawAxis } = bodyAxes(
      pose.direction,
      config.azimuth,
      pose.bank,
      pose.referenceRight,
    )
    const applied = { ...commandMoment }
    // Shift all centerline force arms to the actual mass center. A motor
    // on the body axis now produces a couple after asymmetric blade loss.
    // Uniform gravity still acts at the CG.
    applied.pitch += y * thrust
    applied.yaw += x * thrust
    const total = dragArea + canopy
    let rollStiffness = 0
    const dragDownArm = geometry.dragPitch - y * total
    const dragRightArm = geometry.dragYaw - x * total
    if (total && (dragDownArm || dragRightArm)) {
      const axial = -dot(drag, pose.direction) / total
      applied.pitch += dragDownArm * axial
      applied.yaw += dragRightArm * axial
      if (directional) {
        const dragDown = dot(drag, pitchAxis) / total
        const dragRight = dot(drag, yawAxis) / total
        applied.roll += dragRightArm * dragDown - dragDownArm * dragRight
        rollStiffness += dragRightArm * dragRight + dragDownArm * dragDown
      }
    }
    const arm = total ? center - (dragArea * dragCenter) / total : 0
    const speed = norm(relative)
    const pressureSlope = dragArea ? 0.5 * rho * speed : 0
    const slope = pressureSlope * liftFactor
    if (physicsVersion >= 18) {
      applied.pitch += 2 * slope * wake.pitch
      applied.yaw += 2 * slope * wake.yaw
      applied.roll += 2 * slope * wake.roll
    }
    // Simplified normal-force slope and rate derivatives for the game. The
    // passive couple opposes sideslip for aft fins, reversing for forward fins.
    const down = dot(flowVelocity, pitchAxis)
    const right = dot(flowVelocity, yawAxis)
    const dragMoment = scale(drag, arm)
    const pitchMoment = add(dragMoment, scale(flowVelocity, 2 * slope * restoring.pitch))
    const yawMoment = directional
      ? add(dragMoment, scale(flowVelocity, 2 * slope * restoring.yaw))
      : pitchMoment
    const cross = 2 * slope * restoring.cross
    // Linearize the restoring moment at the end of the swing, using
    // Δθ ≈ dt (ω₀ + ω₁)/2 to avoid oscillations across 100 Hz samples.
    const correction = restoringPart(
      dot(pitchMoment, pose.direction) * dt * 0.5,
      dot(yawMoment, pose.direction) * dt * 0.5,
      cross * dot(relative, pose.direction) * dt * 0.5,
    )
    applied.pitch +=
      dot(pitchMoment, pitchAxis) +
      cross * right -
      correction.pitch * old.pitch -
      correction.cross * old.yaw
    applied.yaw +=
      dot(yawMoment, yawAxis) + cross * down - correction.yaw * old.yaw - correction.cross * old.pitch
    // The normal of an unbalanced blade also turns with bank. As the body
    // rolls, d(down)/d(bank) = -right and d(right)/d(bank) = down. Include
    // that slope in the implicit step to avoid overshooting the neutral bank
    // on light vehicles travelling nearly sideways.
    rollStiffness += 2 * slope * (rollPitch * right - rollYaw * down)
    const rollCorrection = Math.max(0, rollStiffness) * dt * 0.5
    applied.roll += 2 * slope * (rollPitch * down + rollYaw * right) - rollCorrection * old.roll
    const tether = total ? (norm(drag) * canopy * Math.abs(center)) / total : 0
    const tetherDamping = 2 * Math.sqrt(tether * properties.inertia.pitch)
    const bodyArea = dragArea * config.rocket.length ** 2
    // Match the passive normal-force slope (2 * slope) used for crossflow.
    // Through v16 roll used an independent empirical gain on planform area.
    const finRoll = (physicsVersion >= 17 ? 2 : 24) * rollArea * liftFactor
    const damping = {
      transverse:
        pressureSlope * (10 * rateArea.pitch * liftFactor + bodyArea) + tetherDamping + correction.pitch,
      yaw: pressureSlope * (10 * rateArea.yaw * liftFactor + bodyArea) + tetherDamping + correction.yaw,
      cross: slope * 10 * rateArea.cross + correction.cross,
      roll: pressureSlope * (finRoll + dragArea * config.rocket.diameter ** 2) + rollCorrection,
    }
    if (physicsVersion >= 19) {
      // Summing mirrored blade projections can leave a few ulps of
      // transverse moment. In an unstable but symmetric tumble that
      // roundoff alone can seed a spin. Cancel only at the force scale
      // of this sample, before integration, never an existing body rate.
      const precision = 32 * Number.EPSILON
      const scale =
        Math.hypot(applied.pitch, applied.yaw, applied.roll) +
        norm(dragMoment) +
        norm(pitchMoment) +
        norm(yawMoment)
      const noise = precision * scale
      if (!old.pitch && Math.abs(applied.pitch) < noise) applied.pitch = 0
      if (!old.yaw && Math.abs(applied.yaw) < noise) applied.yaw = 0
      if (!old.roll && Math.abs(applied.roll) < noise) applied.roll = 0
      if (Math.abs(damping.cross) < precision * Math.max(damping.transverse, damping.yaw))
        damping.cross = 0
    }
    return { applied, damping, rollStiffness }
  }
  const old = prev.rotation?.rate ?? stationary()
  if (physicsVersion >= 19) return integrateAttitude(prev, properties, old, moments, dt, physicsVersion)
  const { applied, damping } = moments(prev, old, dt)
  const rotation = integrateRates(properties, old, applied, damping, dt, physicsVersion)
  const { direction, bank } = rotate(prev, old, rotation.rate, dt, physicsVersion >= 14)
  return {
    rotation,
    direction,
    bank,
    referenceRight: transportRight(prev.referenceRight, prev.direction, direction),
  }
}
