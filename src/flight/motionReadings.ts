import { rocketPose } from '../scene/orientation.ts'
import type { Frame } from '../types.ts'

export function cgOffsetMm(frame: Pick<Frame, 'rotation'>) {
  const offset = frame.rotation?.offset
  return offset && 1000 * Math.hypot(offset.right, offset.down)
}

type PoseSample = Pick<Frame, 'time' | 'direction' | 'bank' | 'referenceRight'>

// The log measures the animation as recorded. It never advances the vehicle
// or derives rotation from controls. A single pose has no measured rate.
export function recordedRotation(frames: readonly PoseSample[], index: number, azimuth: number) {
  const current = frames[index]
  const prev = frames[index - 1]
  if (!current || !prev || current.time <= prev.time) return {}
  const elapsed = current.time - prev.time
  const from = rocketPose(prev, azimuth).quaternion
  const to = rocketPose(current, azimuth).quaternion
  const delta = to.multiply(from.invert())
  // q and -q represent the same pose. Use the shortest arc between frames.
  const angle = 2 * Math.atan2(Math.hypot(delta.x, delta.y, delta.z), Math.abs(delta.w))
  const rotationSpeed = (angle * 180) / (Math.PI * elapsed)
  // Recorded bank is already unwrapped, including across complete turns.
  const rollRate = (current.bank - prev.bank) / elapsed
  const before = frames[index - 2]
  if (!before || before.time >= prev.time) return { rotationSpeed, rollRate }
  const prevRate = (prev.bank - before.bank) / (prev.time - before.time)
  const rollAcceleration = (2 * (rollRate - prevRate)) / (current.time - before.time)
  return { rotationSpeed, rollRate, rollAcceleration }
}
