import type { Config, FinFlow, FinFlowMap, Frame, Rocket, Vec } from '../types.ts'
import type { airframe } from './airframe.ts'
import { finKey, type Deflection } from './fins.ts'
import { routedFraction } from './routing.ts'
import { hingePose, type HingeStep } from './hinges.ts'
import type { WakeStep } from './wake.ts'
import { normalFactor } from './compressibility.ts'
import { bodyAxes, dot } from './vector.ts'

type Geometry = ReturnType<typeof airframe>

// Illustrative defaults. Imports give the outline, but no measured lift polar
// or attachment rating. The two angles keep marginal flow from chattering.
const separation = 22
const reattachment = 16
const rootStrength = 12 // N·m per metre of attached root
// Illustrative transient allowance in seconds of excess bending. At twice
// the rating one 10 ms interval is enough, at 1.25 times it takes 40 ms.
const excessAllowance = 0.01

// Only v11 inferred a different default for imports. Preserve it on replay.
export function finLossEnabled(config: Config, version: number) {
  if (version < 11) return true
  return (
    config.simulateFinLoss ??
    (version !== 11 ||
      !(
        'importNumber' in config.rocket ||
        'importNumber' in config.motor ||
        config.rocket.embeddedMotor
      ))
  )
}

// The two curves bound a continuous response. On entry follow the 22°
// curve, on recovery keep the previous loss until the 16° curve catches up.
// A small reversal of the angle cannot switch the whole load in one tick.
function stalledEfficiency(degrees: number, prior?: FinFlow) {
  const entry = 1 / (1 + (Math.max(0, degrees - separation) / 12) ** 2)
  const recovery = 1 / (1 + ((degrees - reattachment) / 12) ** 2)
  return Math.max(recovery, Math.min(entry, prior?.efficiency ?? 1))
}

function overloadAtRoot(moment: number, limit: number, prior: FinFlow | undefined, dt: number) {
  const excess = Math.abs(moment) / limit - 1
  if (!(excess > 1e-12)) return
  const last = prior?.overload
  // A return below the rating or a load reversal ends this excursion.
  const carried = last && Math.sign(last.moment) === Math.sign(moment) ? last.excessSeconds : 0
  return { moment, limit, excessSeconds: carried + dt * excess }
}

export function surfaceFlow(
  config: Config,
  geometry: Geometry,
  prev: Frame,
  command: Deflection,
  relative: Vec,
  properties: Pick<NonNullable<Frame['rotation']>, 'center' | 'offset'>,
  rho: number,
  time: number,
  dt: number,
  events: string[],
  directional: boolean,
  allowLoss: boolean,
  soundSpeed?: number,
  passive = false,
  hinges?: HingeStep,
  wakes?: WakeStep,
): FinFlowMap | undefined {
  // An explicit zero Cd is R7's drag-free reference model.
  if (
    (!passive && !geometry.controlArea) ||
    !geometry.dragArea ||
    prev.onGuide ||
    prev.onPad ||
    !prev.rotation
  )
    return prev.finFlow
  const { pitchAxis, yawAxis } = bodyAxes(prev.direction, config.azimuth, prev.bank, prev.referenceRight)
  // Body-fixed offsets give the velocity of the centerline relative to
  // the actual CG. The blade's radial and longitudinal terms follow below.
  const { center, offset: cg } = properties
  const { rate } = prev.rotation
  const freeForward = dot(relative, prev.direction)
  const freeDown = dot(relative, pitchAxis)
  const freeRight = dot(relative, yawAxis)
  const forward = freeForward + (cg ? rate.pitch * cg.down + rate.yaw * cg.right : 0)
  const airspeed2 = dot(relative, relative)
  const down = freeDown - rate.roll * (cg?.right ?? 0)
  const right = freeRight + rate.roll * (cg?.down ?? 0)
  const legacy = prev.finReference === undefined
  // At zero mount angle the rendered root points down. Positive roll
  // moves this root left. v7 placed it on the opposite side in the solver.
  const radialSign = legacy ? 1 : -1
  let changed: Record<string, FinFlow> | undefined
  // The wake sweep runs nose to tail. Keep simultaneous events in the
  // original catalogue order used by the log and legacy recordings.
  let byBlade: Map<string, string[]> | undefined
  const emit = (key: string, message: string) => {
    if (!wakes) events.push(message)
    else {
      byBlade ??= new Map()
      const list = byBlade.get(key) ?? []
      list.push(message)
      byBlade.set(key, list)
    }
  }
  for (const hinge of wakes?.blades ?? (passive ? geometry.blades : geometry.hinges)) {
    const { fin, key, sin, cos, offset, radius, area, chord } = hinge
    const prior = prev.finFlow?.[key]
    const moving = geometry.selected(fin)
    if ((!moving && !passive) || prior?.detached || !area) continue
    // Project the air-relative velocity at the blade centroid into its chord
    // plane, including the local velocity from body rotation (ω × r).
    const arm = offset - center
    let normal =
      (down - arm * rate.pitch) * sin + (right - arm * rate.yaw) * cos + radialSign * radius * rate.roll
    let axial = forward + radialSign * radius * (rate.pitch * cos - rate.yaw * sin)
    const angle = moving
      ? (config.finLimit * routedFraction(config, hinge, command, prev.finReference) * Math.PI) / 180
      : 0
    if (hinges && moving) {
      const pose = hingePose(hinge, angle)
      hinges.poses[key] = pose
      const swing = rate.pitch * sin + rate.yaw * cos
      // Include the angular velocity of the body at the displaced centroid,
      // and the velocity of the panel relative to its own stationary hinge.
      // The ideal instantaneous actuator has no finite transit interval.
      const oldAngle =
        (config.finLimit * routedFraction(config, hinge, prev, prev.finReference) * Math.PI) / 180
      const travel = config.servo.model === 'instant' ? 0 : (angle - oldAngle) / dt
      const du = pose.dForward * travel - pose.normal * swing
      const dv = pose.dNormal * travel + pose.forward * swing
      axial += du
      normal += dv
      // Steering is referenced to full free-stream pressure. Include the
      // change from the hinge motion alone, retaining spanwise flow in that
      // reference. Body rotation already contributes to stall and damping.
      if (angle && airspeed2 >= 1 && (du || dv)) {
        const freeNormal = freeDown * sin + freeRight * cos
        const change = du * (2 * freeForward + du) + dv * (2 * freeNormal + dv)
        hinges.ratios[key] = Math.max(0, 1 + change / airspeed2)
      }
    }
    const wake = wakes?.receive(hinge, forward, down, right, rate, center)
    if (wake && hinges && moving) {
      hinges.ratios[key] = (hinges.ratios[key] ?? 1) * wake.pressureRatio
    }
    const speed2 = (axial * axial + normal * normal) * (wake?.pressureRatio ?? 1)
    // Normalize by at least 1 m/s near zero flow. The old hard cutoff
    // could switch an entire pair from full effectiveness to deep stall.
    const weight = speed2 >= 1 ? 1 : directional ? Math.sqrt(speed2) : 0
    const turn = wake ? (wake.angle * Math.PI) / 180 : 0
    const incidence = weight * Math.sin(Math.atan2(normal, axial) + angle + turn)
    const degrees = (Math.asin(Math.min(1, Math.abs(incidence))) * 180) / Math.PI
    const stalled = degrees >= (prior?.stalled ? reattachment : separation)
    const efficiency = !stalled
      ? 1
      : directional
        ? stalledEfficiency(degrees, prior)
        : 1 / (1 + ((degrees - reattachment) / 12) ** 2)
    // The interval that breaks a fin is its last loaded interval.
    wakes?.shed(hinge, incidence, efficiency)
    // Drag is integrated using the whole vehicle's speed. Remove the
    // spanwise component from the pressure acting on this stalled blade.
    const pressureRatio = directional ? Math.min(1, speed2 / Math.max(1, airspeed2)) : 1
    // Even a separated surface carries pressure. Use the uncapped air load
    // for bending, independent of the game's maximum turn rate.
    const response = soundSpeed ? normalFactor(Math.sqrt(speed2) / soundSpeed) : 1
    const force = 0.5 * rho * speed2 * area * 0.7 * incidence * response
    const bending = force * Math.max(0, radius - config.rocket.diameter / 2)
    const overload =
      legacy || !fin.freeform
        ? undefined
        : overloadAtRoot(bending, rootStrength * hinge.rootChord, prior, dt)
    const detached =
      allowLoss &&
      (legacy
        ? Math.abs(bending) > rootStrength * chord
        : (overload?.excessSeconds ?? 0) >= excessAllowance - 1e-12)
    if (!allowLoss && overload && !prior?.overload)
      emit(key, hinge.label + ' · ' + hinge.index + ' overload')
    if (!detached && !stalled && !overload && !prior) continue
    changed ??= { ...prev.finFlow }
    const name = hinge.label + ' · ' + hinge.index
    if (detached) {
      emit(key, name + ' detached')
    } else if (stalled !== !!prior?.stalled) {
      emit(key, name + (stalled ? ' stalled' : ' flow restored'))
    }
    if (!stalled && !detached && !overload) {
      delete changed[key]
    } else {
      changed[key] = {
        detached,
        stalled: stalled && !detached,
        efficiency,
        extraDragArea: stalled ? area * incidence ** 2 * (1 - efficiency) * pressureRatio : 0,
        ...(overload && { overload }),
        ...(detached && { detachedAt: time }),
      }
    }
  }
  if (byBlade) {
    for (const h of geometry.blades) {
      const pending = byBlade.get(h.key)
      if (pending) events.push(...pending)
    }
  }
  if (!changed) return prev.finFlow
  return Object.keys(changed).length ? changed : undefined
}

// A torn blade carried load during the interval that ended in its loss.
export function missing(flow: FinFlow | undefined, time?: number) {
  return !!flow?.detached && (time === undefined || flow.detachedAt !== time)
}

// Preserve the catalog, IDs and original numbering. Removed blades also
// leave the dry mass budget used for translation and component reactions.
const bodies = new WeakMap<FinFlowMap, { original: Rocket; remaining: Rocket }>()
export function remainingBody(rocket: Rocket, flow?: FinFlowMap, time?: number): Rocket {
  if (!flow) return rocket
  const cached = bodies.get(flow)
  if (
    cached?.original === rocket &&
    (time === undefined || !Object.values(flow).some((f) => f.detachedAt === time))
  )
    return cached.remaining
  if (!Object.values(flow).some((f) => missing(f, time))) return rocket
  let total = 0,
    removed = 0
  const parts = rocket.parts.map((part) => {
    total += part.mass
    const set = rocket.fins.find((fin) => fin.id === part.id)
    if (!set) return part
    let lost = 0
    for (let i = 1; i <= set.count; i++) if (missing(flow[finKey(set.id, i)], time)) lost++
    if (!lost) return part
    const delta = (part.mass * lost) / set.count
    removed += delta
    return { ...part, mass: part.mass - delta }
  })
  if (!removed) return rocket
  const remaining = { ...rocket, parts, dryMass: rocket.dryMass * (1 - removed / total) }
  if (time === undefined) bodies.set(flow, { original: rocket, remaining })
  return remaining
}
