import type { Frame } from '../types.ts'
import { sampleTime } from '../physics/clock.ts'
import { bodyAxes, dot, sub } from '../physics/vector.ts'
import { gravity } from '../physics/airframe.ts'

// Dimensionless motion for the recording viewer only. The drive is relative
// to a recording's own peak and cannot provide an onset speed or load limit.
export type FlexSample = { bend: number; flutter: number; pressure: number }

export function flexHistory(frames: readonly Frame[]): FlexSample[] {
  let maxPressure = 0
  let maxSide = 0
  const levels = frames.map((frame, i) => {
    const pressure = frame.air?.dynamicPressure ?? 0
    maxPressure = Math.max(maxPressure, pressure)
    const prev = frames[i - 1]
    if (!prev || frame.onGuide || frame.onPad || prev.onGuide || prev.onPad) return
    const { pitchAxis } = bodyAxes(prev.direction, 0, prev.bank, prev.referenceRight)
    const side = dot(sub(frame.acceleration, gravity), pitchAxis)
    maxSide = Math.max(maxSide, Math.abs(side))
    return side
  })
  let bend = 0,
    speed = 0,
    twist = 0,
    spin = 0,
    last = 0
  return levels.map((side, i) => {
    const q = maxPressure ? (frames[i].air?.dynamicPressure ?? 0) / maxPressure : 0
    if (side === undefined) {
      bend = speed = twist = spin = last = 0
      return { bend: 0, flutter: 0, pressure: q }
    }
    const drive = maxSide > 1e-9 ? side / maxSide : 0
    const elapsed = sampleTime(frames[i]) - sampleTime(frames[i - 1])
    // The body rings down after a load change. The illustrated fin mode
    // loses damping near peak relative pressure. Nonlinear damping bounds
    // its amplitude. Changes in airflow excite an initially still mode.
    spin += (q - last) * 0.25
    last = q
    const n = Math.max(1, Math.ceil(elapsed * 400 - 1e-9))
    const h = elapsed / n
    for (let k = 0; k < n; k++) {
      speed += h * 19 * (drive - bend - 0.48 * speed)
      bend += h * 19 * speed
      const damping = 0.26 - 0.56 * q + 0.7 * twist * twist
      spin += h * 67 * (0.04 * q * speed - twist - damping * spin)
      twist += h * 67 * spin
    }
    return { bend: Math.tanh(bend * 1.5), flutter: Math.tanh(twist), pressure: q }
  })
}
