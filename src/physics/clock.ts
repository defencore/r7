import type { Frame } from '../types.ts'

// Input samples and replay indices stay on this clock even when contact
// shortens the integration interval of the last sample.
export const HZ = 100
export const DT = 1 / HZ

// Keep seeking on the 100 Hz grid. Read physical time for measurements.
export function sampleTime(sample: Pick<Frame, 'time' | 'contactTime'>) {
  return sample.contactTime ?? sample.time
}

export function timeAtTick(frames: readonly Frame[], tick: number) {
  const sample = frames[Math.round(tick * HZ)]
  return sample ? sampleTime(sample) : tick
}

export const rotationLimit = 'Rotation unresolved'
export function ended(frame: Pick<Frame, 'phase' | 'landed'>) {
  return frame.landed || frame.phase === rotationLimit
}
