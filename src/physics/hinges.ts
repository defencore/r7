import type { FinFlowMap, FinWakeMap, Frame, Vec } from '../types.ts'
import type { airframe } from './airframe.ts'
import { bodyAxes, dot } from './vector.ts'

type Geometry = ReturnType<typeof airframe>
type Blade = Geometry['hinges'][number]

// Uniform pressure on a thin panel puts the resultant at its area centroid.
// The radial hinge does not move. Positive deflection moves an aft point
// toward the blade's positive transverse normal, matching the rendered mesh.
export function hingePose(blade: Blade, angle: number) {
  const arm = blade.offset - blade.fin.offset - blade.pivot
  const sin = Math.sin(angle)
  const cos = Math.cos(angle)
  return {
    forward: arm * (1 - cos),
    normal: arm * sin,
    // Derivative of position with respect to the signed angle in radians.
    dForward: arm * sin,
    dNormal: arm * cos,
    steering: 0,
  }
}

// Scratch data for one trial interval only. Store the small scalar readings
// on the frame, never the temporary geometry or the previous frame itself.
export class HingeStep {
  poses: Record<string, ReturnType<typeof hingePose>> = {}
  ratios: Record<string, number> = {}

  moments(
    geometry: Geometry,
    prev: Frame,
    velocity: Vec,
    slope: number,
    wake?: FinWakeMap,
    flow?: FinFlowMap,
  ) {
    const result: Record<string, number> = {}
    const { pitchAxis, yawAxis } = bodyAxes(prev.direction, 0, prev.bank, prev.referenceRight)
    const down = dot(velocity, pitchAxis)
    const right = dot(velocity, yawAxis)
    for (const h of geometry.hinges) {
      const pose = this.poses[h.key]
      if (!pose) continue
      // Decompose the existing implicit crossflow solution per blade.
      // This is a reaction on the actuator, not another external body couple.
      const trail = wake?.[h.key]
      const scale = (trail?.pressureRatio ?? 1) * (flow?.[h.key]?.efficiency ?? 1)
      const passive =
        -slope * h.projectedArea * scale * (down * h.sin + right * h.cos + (trail?.normal ?? 0))
      const moment = pose.steering + pose.dNormal * passive
      if (Math.abs(moment) > 1e-14) result[h.key] = moment
    }
    return result
  }
}
