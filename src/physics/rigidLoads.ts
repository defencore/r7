import type { Config, FinAxes, Frame, Part, Rocket, Vec } from '../types.ts'
import type { airframe } from './airframe.ts'
import { DT, sampleTime } from './clock.ts'
import { motorCenter, partSection } from './inertia.ts'
import { add, bodyAxes, cross, scale, sub, transportRight, unit, zero } from './vector.ts'

// The tensor solver uses (-right, down, forward). Reverse the first axis
// before taking ordinary right-handed cross products in (right, down, forward).
const angular = (v: FinAxes): Vec => ({ x: -v.pitch, y: v.yaw, z: v.roll })

// The force interval has a single mean mass distribution. Use its centroid
// and the achieved rates (including their limits) for the same interval.
export function attachmentMotion(
  config: Config,
  frame: Frame,
  body: Rocket,
  geometry: ReturnType<typeof airframe>,
  specific: Vec,
) {
  const { center, offset, rate, acceleration } = frame.rotation!
  const end = sampleTime(frame)
  const dt = frame.time === 0 ? 0 : DT + (end - frame.time)
  const alpha = angular(acceleration)
  const omega = sub(angular(rate), scale(alpha, dt / 2))
  const forward = unit(add(frame.direction, frame.loadDirection), frame.direction)
  const ref = transportRight(frame.referenceRight, frame.direction, forward)
  const bank = frame.bank - (omega.z * dt * 90) / Math.PI
  const { yawAxis: right, pitchAxis: down } = bodyAxes(forward, config.azimuth, bank, ref)

  function at(aft: number, x = 0, y = 0) {
    const arm = { x: x - (offset?.right ?? 0), y: y - (offset?.down ?? 0), z: center - aft }
    const local = add(cross(alpha, arm), cross(omega, cross(omega, arm)))
    const transverse = add(scale(right, local.x), scale(down, local.y))
    return add(specific, add(transverse, scale(forward, local.z)))
  }

  // Forces are reported per assembly. Opposite blades cancel in the mean
  // even when each individual blade carries a large centripetal load.
  const sets = geometry.stations.map(() => ({ count: 0, right: 0, down: 0 }))
  for (const { stationIndex, radius, sin, cos } of geometry.blades) {
    const set = sets[stationIndex]
    set.count++
    set.right -= radius * sin
    set.down += radius * cos
  }
  function partSpecific(part: Part, station: number) {
    if (station < 0) return at(partSection(body, part).center)
    const set = sets[station]
    if (!set.count) return zero()
    const { offset: aft, fin } = geometry.stations[station]
    if (set.count > 1 && set.count === fin.count) return at(aft)
    return at(aft, set.right / set.count, set.down / set.count)
  }

  // Match the normalization in dryProperties even when imported component
  // mass estimates do not add up to the specified dry mass.
  const total = body.parts.reduce((sum, part) => sum + Math.max(0, part.mass), 0)
  return {
    massScale: total ? body.dryMass / total : 0,
    partSpecific,
    motorSpecific: at(motorCenter(body, config.motor, end - dt / 2)),
  }
}
