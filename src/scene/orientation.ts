import * as T from 'three'
import { bodyAxes } from '../physics/vector.ts'
import type { Frame } from '../types.ts'

type Pose = Pick<Frame, 'direction' | 'bank'> & Partial<Pick<Frame, 'referenceRight'>>

/**
 * Body frame shared by the mesh, onboard cameras and flight instruments.
 * X is right, Y runs from the nozzle to the nose, Z is the pilot's up.
 * The recorded transverse axis keeps this independent of playback order.
 */
export function rocketPose(frame: Pose, azimuth: number) {
  const y = new T.Vector3().copy(frame.direction).normalize()
  const { pitchAxis, yawAxis } = bodyAxes(y, azimuth, frame.bank, frame.referenceRight)
  const x = new T.Vector3().copy(yawAxis)
  const z = new T.Vector3().copy(pitchAxis).negate()
  return {
    x,
    y,
    z,
    quaternion: new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, z)),
  }
}

const up = new T.Vector3(0, 1, 0)
const drag = new T.Vector3()
const canopyWorld = new T.Quaternion()

// The cords extend along local +Y. Body and canopy share the recorded drag
// direction. Rebuild the pose even when slack so seeks never reuse a past tilt.
export function setChuteOrientation(
  chute: T.Object3D,
  craft: T.Object3D,
  frame: Pick<Frame, 'dragForce' | 'canopyLoad'>,
  physicsVersion: number,
) {
  chute.quaternion.copy(craft.quaternion).invert()
  if (physicsVersion < 13 || !frame.dragForce || (frame.canopyLoad ?? 0) <= 1e-6) return
  const force = drag.copy(frame.dragForce).length()
  if (force > 1e-6 && Number.isFinite(force)) {
    chute.quaternion.multiply(canopyWorld.setFromUnitVectors(up, drag.divideScalar(force)))
  }
}

export interface Orientation {
  elevation: number
  upAngle: number
}

// Screen distance below the optical axis, before rotating by upAngle.
// The zero mark coincides with the level plane in the perspective camera.
export function pitchOffset(elevation: number, mark: number, height: number, fov: number) {
  const angle = elevation - mark
  if (Math.abs(angle) >= 90) return null
  const focal = height / (2 * Math.tan(T.MathUtils.degToRad(fov / 2)))
  return focal * Math.tan(T.MathUtils.degToRad(angle))
}

// Project gravity's opposite (world +Y) onto the rocket's transverse axes.
// Looking from tail to nose, instrument angles increase clockwise. A vertical
// rocket has no unique projected up, so show the pole instead of an arrow.
export function orientation(frame: Pose, azimuth: number): Orientation {
  const { x, y, z } = rocketPose(frame, azimuth)
  const transverse = Math.hypot(x.y, z.y)
  return {
    elevation: T.MathUtils.radToDeg(Math.atan2(y.y, transverse)),
    upAngle: transverse < 1e-8 ? 0 : T.MathUtils.radToDeg(Math.atan2(x.y, z.y)),
  }
}
