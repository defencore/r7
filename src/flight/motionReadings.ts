import { sampleTime } from '../physics/clock.ts'
import { rocketPose } from '../scene/orientation.ts'
import type { Frame } from '../types.ts'

export function cgOffsetMm(frame: Pick<Frame, 'rotation'>) {
  const offset = frame.rotation?.offset
  return offset && 1000 * Math.hypot(offset.right, offset.down)
}

type PoseSample = Pick<
  Frame,
  'time' | 'contactTime' | 'direction' | 'bank' | 'referenceRight' | 'rotation'
>

// The log measures the animation as recorded. It never advances the vehicle
// or derives rotation from controls. A single pose has no measured rate.
export function recordedRotation(frames: readonly PoseSample[], index: number, azimuth: number) {
  const current = frames[index]
  const prev = frames[index - 1]
  if (!current || !prev) return {}
  const elapsed = sampleTime(current) - sampleTime(prev)
  if (elapsed <= 0) return {}
  const angle = current.rotation?.sweptAngle ?? poseAngle(prev, current, azimuth)
  const rotationSpeed = (angle * 180) / (Math.PI * elapsed)
  // Recorded bank is already unwrapped, including across complete turns.
  const rollRate = (current.bank - prev.bank) / elapsed
  const before = frames[index - 2]
  if (!before || sampleTime(before) >= sampleTime(prev)) return { rotationSpeed, rollRate }
  const prevRate = (prev.bank - before.bank) / (sampleTime(prev) - sampleTime(before))
  const rollAcceleration = (2 * (rollRate - prevRate)) / (sampleTime(current) - sampleTime(before))
  return { rotationSpeed, rollRate, rollAcceleration }
}

function poseAngle(prev: PoseSample, current: PoseSample, azimuth: number) {
  const from = rocketPose(prev, azimuth).quaternion
  const to = rocketPose(current, azimuth).quaternion
  const delta = to.multiply(from.invert())
  // q and -q represent the same pose. Use the shortest arc between frames.
  return 2 * Math.atan2(Math.hypot(delta.x, delta.y, delta.z), Math.abs(delta.w))
}
