import type { Config, Frame, Load, Vec } from '../types.ts'
import { airframe, G, gravity, withFlow } from './airframe.ts'
import { missing, remainingBody } from './airflow.ts'
import { finSide } from './fins.ts'
import { routedFraction } from './routing.ts'
import { attachmentMotion } from './rigidLoads.ts'
import { servoTorque } from './servo.ts'
import { add, cross, dot, norm, scale, sub, zero } from './vector.ts'

// Accelerometer loads, resolved in the same frame as the applied thrust.
// Differencing velocity includes the pad or guide reaction when constrained.
export function loadFactors(acceleration: Vec, axis: Vec) {
  const specific = sub(acceleration, gravity)
  return {
    g: norm(specific) / G,
    axialG: dot(specific, axis) / G,
    lateralG: norm(cross(specific, axis)) / G,
  }
}

type Geometry = ReturnType<typeof airframe>
type Hinge = Geometry['hinges'][number]

export function normalForce(hinge: Hinge, frame: Frame, config: Pick<Config, 'finRouting'> = {}) {
  const flow = frame.finFlow?.[hinge.key]
  if (missing(flow, frame.time)) return 0
  const fraction = routedFraction(config, hinge, frame, frame.finReference)
  if (!fraction || !frame.finPressure) return 0
  // Resolve the signed force into the same steering convention as surfaceResponse.
  const sign = frame.centerOfMass !== undefined ? -1 : finSide(hinge.offset, frame.finReference)
  return (
    sign *
    frame.finPressure *
    (frame.pressureRatios?.[hinge.key] ?? 1) *
    hinge.projectedArea *
    fraction *
    (flow?.efficiency ?? 1)
  )
}

// Avoid retaining a new array of fin records for each 10 ms of replay.
export function maxFinLoad(geometry: Geometry, frame: Frame) {
  let peak = 0
  if (frame.finPressure) {
    for (const h of geometry.hinges) {
      if (geometry.selected(h.fin)) peak = Math.max(peak, Math.abs(normalForce(h, frame, geometry)))
    }
  }
  return peak
}

export function finLoads(config: Config, frame: Frame) {
  const { hinges, selected } = airframe(config)
  return hinges.map((h) => {
    const active = selected(h.fin)
    const flow = frame.finFlow?.[h.key]
    const detached = !!flow?.detached
    const hingeMoment =
      active && frame.hingeMoments && !missing(flow, frame.time)
        ? (frame.hingeMoments[h.key] ?? 0)
        : undefined
    return {
      id: h.fin.id,
      name: h.fin.name,
      index: h.index,
      active,
      detached,
      overload: missing(flow, frame.time) ? undefined : flow?.overload,
      stalled: !!flow?.stalled,
      efficiency: detached ? 0 : (flow?.efficiency ?? 1),
      angle:
        active && (!detached || flow?.detachedAt === frame.time)
          ? config.finLimit * routedFraction(config, h, frame, frame.finReference)
          : 0,
      normal: active ? normalForce(h, frame, config) : 0,
      hingeMoment,
      servoLoad:
        hingeMoment !== undefined && config.servo.model !== 'instant'
          ? Math.abs(hingeMoment) / servoTorque(config.servo)
          : undefined,
    }
  })
}

// Peak magnitude per hinge and its first occurrence across the recording.
export function finPeaks(config: Config, frames: Frame[]) {
  const { hinges, selected } = airframe(config)
  return hinges.map((h) => {
    let peak = 0,
      time = 0
    if (selected(h.fin)) {
      for (const frame of frames) {
        if (frame.maxFinLoad <= peak) continue
        const force = Math.abs(normalForce(h, frame, config))
        if (force > peak) {
          peak = force
          time = frame.time
        }
      }
    }
    return { peak, time }
  })
}

// Subtract direct external forces from the load at each assembly centroid.
// Through v13 all parts shared the center's acceleration. This is a resultant
// force estimate, without attachment moments, local stress or ground impact.
export function loads(config: Config, frame: Frame): Load[] {
  const rocket = remainingBody(config.rocket, frame.finFlow, frame.time)
  const base = airframe(config)
  const geometry = withFlow(base, frame.finFlow, frame.time, frame.finReference, frame.wake)
  const { controlArea, finAreas, dragArea, selected, partDragAreas } = geometry
  const specific = sub(frame.acceleration, gravity)
  const motion =
    frame.centerOfMass !== undefined && frame.rotation
      ? attachmentMotion(config, frame, rocket, geometry, specific)
      : undefined
  const parachute = frame.canopyDragArea
  const factor = frame.loadDragFactor ?? 1
  const totalArea = Math.max(1e-9, dragArea * factor + parachute)
  const drag = frame.dragForce ?? zero()
  const steering = frame.steeringForce ?? zero()
  const recoveryPart = rocket.parts.find((part) => part.type === 'parachute')
  const results = rocket.parts.map((part) => {
    const station = rocket.fins.findIndex((set) => set.id === part.id)
    const fin = rocket.fins[station]
    const area = finAreas.get(part.id) ?? 0
    const localDrag = part === recoveryPart ? parachute : (partDragAreas.get(part.id) ?? 0) * factor
    let external = scale(drag, localDrag / totalArea)
    if (fin && frame.crossflow) external = add(external, frame.crossflow.bySet[station])
    if (fin && controlArea > 0 && (selected(fin) || frame.steeringBySet?.has(part.id))) {
      const share = frame.steeringBySet
        ? (frame.steeringBySet.get(fin.id) ?? zero())
        : scale(steering, area / controlArea)
      external = add(external, share)
    }
    const local = motion?.partSpecific(part, station) ?? specific
    const mass = motion ? Math.max(0, part.mass) * motion.massScale : part.mass
    const reaction = sub(scale(local, mass), external)
    return { id: part.id, name: part.name, g: motion ? norm(local) / G : frame.g, force: norm(reaction) }
  })
  const motorMass = frame.loadMass - rocket.dryMass
  const motorSpecific = motion?.motorSpecific ?? specific
  const motorReaction = sub(scale(motorSpecific, motorMass), scale(frame.loadDirection, frame.thrust))
  results.push({
    id: 'motor',
    name: config.motor.name + ' motor',
    g: motion ? norm(motorSpecific) / G : frame.g,
    force: norm(motorReaction),
  })
  return results
}
