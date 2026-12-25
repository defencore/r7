import type { Input, FinAxes, Frame } from '../types.ts'

export type Deflection = FinAxes & Pick<Frame, 'deflections'>
export type Command = Deflection & Pick<Input, 'power'>

// Fin indices are one-based in the scene, flight log and CSV.
export const finKey = (id: string, index: number) => id + ':' + index

// Reserve room for roll when multiple keys are down. The sum of any fin's
// projected lateral and roll commands must stay inside the selected limit.
export function mix({ pitch, yaw, roll, power }: Command) {
  const gain = power / Math.max(1, Math.hypot(pitch, yaw) + Math.abs(roll))
  return { pitch: pitch * gain, yaw: yaw * gain, roll: roll * gain, power }
}

// Fore and aft hinges move oppositely in pitch/yaw, together in roll.
// Fix the mixer at launch so propellant burn cannot reverse a servo mid-flight.
export function finSide(offset: number, reference?: number) {
  return reference !== undefined && offset < reference ? -1 : 1
}

// Share the same signed fraction with the mesh, load calculation and CSV.
export function finFraction(angle: number, command: Deflection, side = 1, key?: string) {
  if (key && command.deflections?.[key] !== undefined) return command.deflections[key]
  const fraction =
    side * (command.pitch * Math.sin(angle) + command.yaw * Math.cos(angle)) + command.roll
  return Math.abs(fraction) < 1e-12 ? 0 : Math.max(-1, Math.min(1, fraction))
}

export function finAngle(angle: number, command: Deflection, limit: number, side = 1, key?: string) {
  return finFraction(angle, command, side, key) * limit
}
