import type { Frame, RotationState, Vec } from '../types.ts'
import { add, bodyAxes, scale, sub } from './vector.ts'

type Pose = Pick<Frame, 'direction' | 'bank' | 'referenceRight'>
type Center = Pick<RotationState, 'center' | 'offset'>

// The scene, launch guide and altitude readout use the tail. Forces act on
// the center of mass, which can also lie off-axis after a blade separates.
export function centerArm(length: number, pose: Pose, cg: Center): Vec {
  const arm = scale(pose.direction, length - cg.center)
  if (!cg.offset || (!cg.offset.down && !cg.offset.right)) return arm
  const { pitchAxis, yawAxis } = bodyAxes(pose.direction, 0, pose.bank, pose.referenceRight)
  return add(arm, add(scale(pitchAxis, cg.offset.down), scale(yawAxis, cg.offset.right)))
}

// Freeze the mass distribution over a single integration interval, as in
// the angular equations. Rebase at each boundary so a changed mass center
// (fuel use or blade loss) never teleports the visible shell.
export function tailAfterRotation(
  length: number,
  translatedTail: Vec,
  previous: Pose,
  next: Pose,
  cg: Center,
) {
  const before = centerArm(length, previous, cg)
  const after = centerArm(length, next, cg)
  return add(translatedTail, sub(before, after))
}
