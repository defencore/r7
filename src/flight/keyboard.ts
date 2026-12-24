import type { Recorder } from './recorder.ts'
import { angleSteps } from '../physics/angles.ts'

export function keyPower(code: string) {
  const match = /^(?:Digit|Numpad)([0-9])$/.exec(code)
  return match ? (Number(match[1]) || 10) / 10 : null
}
// Bind both keyboard and touch input to the same body axes.
export const steeringBindings = [
  ['Q', 'roll', -1, 'Roll counterclockwise', ''],
  ['W', 'pitch', -1, 'Pitch up', 'ArrowUp'],
  ['E', 'roll', 1, 'Roll clockwise', ''],
  ['A', 'yaw', -1, 'Yaw left', 'ArrowLeft'],
  ['S', 'pitch', 1, 'Pitch down', 'ArrowDown'],
  ['D', 'yaw', 1, 'Yaw right', 'ArrowRight'],
] as const

export const steeringKeys = steeringBindings.flatMap(([key, , , , arrow]) =>
  arrow ? ['Key' + key, arrow] : ['Key' + key],
)

// Called once per non-repeating keydown. Keyup never undoes a held angle.
export function angleKey(rec: Recorder, code: string) {
  const power = keyPower(code)
  if (power) return rec.setAngleStep(angleSteps[Math.round(power * 10) - 1])
  for (const [key, axis, sign, , arrow] of steeringBindings) {
    if ('Key' + key === code || arrow === code) return rec.nudge(axis, sign)
  }
}

export function updateKeys(rec: Recorder, keys: Set<string>) {
  rec.input.pitch = rec.input.yaw = rec.input.roll = 0
  for (const [key, axis, direction, , arrow] of steeringBindings) {
    if (keys.has('Key' + key) || (arrow && keys.has(arrow))) rec.input[axis] += direction
  }
}
