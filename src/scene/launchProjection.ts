import { Vector3, type Group } from 'three'
import type { CameraRig } from './camera'

// Positions are in the same unit-length frame as the mount geometry.
export interface LaunchMount {
  base: Group
  radius: number
  dialZ: number
  h: number
}

export type LaunchProjection = ReturnType<typeof projectLauncher>

export function projectLauncher(rig: CameraRig, mount: LaunchMount) {
  const { base, radius, dialZ, h } = mount
  const eye = base.worldToLocal(rig.camera.position.clone())
  const right = new Vector3().setFromMatrixColumn(rig.camera.matrixWorld, 0)
  right.transformDirection(base.matrixWorld.clone().invert())
  const point = (x: number, y: number, z: number) => rig.project(base.localToWorld(new Vector3(x, y, z)))

  function side(sign: number) {
    // Prefer the facing dial. Looking down the rail, pick the dial on the
    // label's own side so the leader doesn't cross the rocket.
    const face = Math.abs(eye.z) > dialZ ? Math.sign(eye.z) : Math.sign(sign * right.z) || 1
    const el = point(sign * Math.sign(right.x) * 0.086, h + 0.068, face * dialZ)
    const r = radius - 0.035
    // Land on the metal lip, not on a degree marking on the scale.
    const az = point(
      r * (0.8 * sign * right.x - 0.6 * right.z),
      0.056,
      r * (0.8 * sign * right.z + 0.6 * right.x),
    )
    const extent = radius + 0.06
    const edge = point(sign * extent * right.x, 0.06, sign * extent * right.z)
    return { el, az, edge }
  }
  return { left: side(-1), right: side(1), width: rig.width, height: rig.height }
}
