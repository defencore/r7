import type { Config, Frame, Load, Vec } from '../types.ts'
import { airframe, G, gravity } from './airframe.ts'
import { finFraction } from './fins.ts'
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

export function normalForce(hinge: Hinge, frame: Frame) {
  return frame.finPressure * hinge.projectedArea * finFraction(hinge.angle, frame)
}

// Avoid retaining a new array of fin records for each 10 ms of replay.
export function maxFinLoad(geometry: Geometry, frame: Frame) {
  let peak = 0
  if (frame.finPressure) {
    for (const h of geometry.hinges) {
      if (geometry.selected(h.fin)) peak = Math.max(peak, Math.abs(normalForce(h, frame)))
    }
  }
  return peak
}

export function finLoads(config: Config, frame: Frame) {
  const { hinges, selected } = airframe(config)
  return hinges.map((h) => {
    const active = selected(h.fin)
    return {
      id: h.fin.id,
      name: h.fin.name,
      index: h.index,
      active,
      angle: active ? config.finLimit * finFraction(h.angle, frame) : 0,
      normal: active ? normalForce(h, frame) : 0,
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
        const force = Math.abs(normalForce(h, frame))
        if (force > peak) {
          peak = force
          time = frame.time
        }
      }
    }
    return { peak, time }
  })
}

// All parts share the rigid body's translational g. Estimate the net load
// transferred through each attachment after removing direct external forces.
// This omits bending, rotational and impact loads.
export function loads(config: Config, frame: Frame): Load[] {
  const { rocket } = config
  const { controlArea, finAreas, dragArea, selected, partDragAreas } = airframe(config)
  const specific = sub(frame.acceleration, gravity)
  const parachute = frame.canopyDragArea
  const totalArea = Math.max(1e-9, dragArea + parachute)
  const drag = frame.dragForce ?? zero()
  const steering = frame.steeringForce ?? zero()
  const recoveryPart = rocket.parts.find((part) => part.type === 'parachute')
  const results = rocket.parts.map((part) => {
    const fin = rocket.fins.find((set) => set.id === part.id)
    const area = finAreas.get(part.id) ?? 0
    const localDrag = part === recoveryPart ? parachute : (partDragAreas.get(part.id) ?? 0)
    let external = scale(drag, localDrag / totalArea)
    if (fin && selected(fin) && controlArea > 0) {
      external = add(external, scale(steering, area / controlArea))
    }
    const reaction = sub(scale(specific, part.mass), external)
    return { id: part.id, name: part.name, g: frame.g, force: norm(reaction) }
  })
  const motorMass = frame.loadMass - rocket.dryMass
  const motorReaction = sub(scale(specific, motorMass), scale(frame.loadDirection, frame.thrust))
  results.push({
    id: 'motor',
    name: config.motor.name + ' motor',
    g: frame.g,
    force: norm(motorReaction),
  })
  return results
}
