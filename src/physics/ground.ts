import type { Config, Frame } from '../types.ts'
import { airframe } from './airframe.ts'
import { routedFraction } from './routing.ts'
import { noseLength, noseProfile } from './outline.ts'
import { DT } from './clock.ts'
import { airSample } from './compressibility.ts'
import { add, bodyAxes, scale, sub } from './vector.ts'

// Support height of the physical shell and thin fin outlines above a flat
// field, using the unscaled model. Cosmetic nozzle and bevels are excluded.
export function groundClearance(config: Config, frame: Frame, geometry = airframe(config)) {
  const { rocket } = config
  const { direction, position } = frame
  const radius = rocket.diameter / 2
  const axial = direction.y
  const spread = Math.hypot(direction.x, direction.z)
  const shoulder = rocket.length - noseLength(rocket)
  let low = Math.min(0, axial * shoulder) - radius * spread
  if (axial < 0) {
    for (const [r, distance] of noseProfile(rocket)) {
      low = Math.min(low, (shoulder + distance) * axial - r * spread)
    }
  }
  const { pitchAxis, yawAxis } = bodyAxes(direction, 0, frame.bank, frame.referenceRight)
  for (const blade of geometry.blades) {
    const { key, fin, sin, cos, pivot } = blade
    if (frame.finFlow?.[key]?.detached) continue
    const radial = pitchAxis.y * cos - yawAxis.y * sin
    const normal = pitchAxis.y * sin + yawAxis.y * cos
    const angle = geometry.selected(fin)
      ? (config.finLimit * routedFraction(config, blade, frame, frame.finReference) * Math.PI) / 180
      : 0
    const chord = axial * Math.cos(angle) - normal * Math.sin(angle)
    const mount = (rocket.length - fin.offset - pivot) * axial + 0.975 * radius * radial
    for (const [aft, span] of fin.points) {
      low = Math.min(low, mount + span * radial + (pivot - aft) * chord)
    }
  }
  return position.y + (Math.abs(low) < 1e-12 ? 0 : low)
}

// Apply contact to this candidate only. The caller discards overshooting
// candidates and keeps the one that first touches the field.
export function checkGround(
  config: Config,
  prev: Frame,
  frame: Frame,
  base: ReturnType<typeof airframe>,
  version: number,
) {
  const { position, velocity } = frame
  if (version >= 14) {
    if (!config.ground || frame.onGuide || position.y > base.reach) return false
    const clearance = groundClearance(config, frame, base)
    if (clearance > 0) return false
    position.y -= clearance
    if (frame.centerOfMass) frame.centerOfMass.y -= clearance
  } else {
    // Older recordings only tested the tail, using linear interpolation.
    if ((version >= 4 && !config.ground) || position.y > 0 || velocity.y > 0) return false
    const f = prev.position.y / Math.max(1e-12, prev.position.y - position.y)
    frame.position = add(prev.position, scale(sub(position, prev.position), f))
    frame.position.y = 0
  }
  if (frame.air) frame.air = airSample(config.siteAltitude + frame.position.y, frame.airspeed)
  frame.landed = true
  frame.phase = 'Landed'
  frame.events.push('Touchdown')
  return true
}

export function firstContact(
  prev: Frame,
  full: Frame,
  at: (dt: number) => Frame,
  version: number,
  reach: number,
): Frame {
  let lo = 0,
    hi = DT,
    impact = full
  // A rotating outline can touch and then lift away during one recorder
  // interval. Probe in time order, only near the field and off the launcher.
  // The probes are independent trials, never additional recorder frames.
  if (
    version >= 15 &&
    !prev.onPad &&
    !prev.onGuide &&
    Math.min(prev.position.y, full.position.y) <= reach
  ) {
    const subdivisions = 8
    for (let i = 1; i < subdivisions; i++) {
      const dt = (i * DT) / subdivisions
      const trial = at(dt)
      if (trial.phase === 'Landed') {
        hi = dt
        impact = trial
        break
      }
      lo = dt
    }
  }
  if (impact.phase !== 'Landed' || (version < 15 && prev.position.y <= 0)) return full

  // Re-evaluate from the original state so the discarded fraction cannot
  // consume propellant, inflate a canopy or produce a spurious overload.
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2
    const trial = at(mid)
    if (trial.phase === 'Landed') {
      impact = trial
      hi = mid
    } else lo = mid
  }
  impact.contactTime = hi === DT ? full.time : prev.time + hi
  return impact
}
