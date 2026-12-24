import type { Input, FinAxes } from '../types.ts'

export type Command = Pick<Input, 'pitch' | 'yaw' | 'roll' | 'power'>

// Reserve room for roll when multiple keys are down. The sum of any fin's
// projected lateral and roll commands must stay inside the selected limit.
export function mix({ pitch, yaw, roll, power }: Command) {
  const gain = power / Math.max(1, Math.hypot(pitch, yaw) + Math.abs(roll))
  return { pitch: pitch * gain, yaw: yaw * gain, roll: roll * gain, power }
}

// Share the same signed fraction with the mesh, load calculation and CSV.
export function finFraction(angle: number, command: FinAxes) {
  const fraction = command.pitch * Math.sin(angle) + command.yaw * Math.cos(angle) + command.roll
  return Math.abs(fraction) < 1e-12 ? 0 : Math.max(-1, Math.min(1, fraction))
}

export function finAngle(angle: number, command: FinAxes, limit: number) {
  return finFraction(angle, command) * limit
}
