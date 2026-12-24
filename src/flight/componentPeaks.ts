import { loads } from '../physics/loads.ts'
import type { Config, Frame } from '../types.ts'

type Peak = { force: number; time: number }
const cache = new WeakMap<Frame[], { config: Config; count: number; peaks: Peak[] }>()

// Recordings are append-only. Keep one maximum per CSV component, including
// the motor, rather than retaining loads for every part at every sample.
export function componentPeaks(config: Config, frames: Frame[]): readonly Peak[] {
  const saved = cache.get(frames)
  const previous = saved?.config === config && saved.count <= frames.length ? saved : undefined
  if (previous?.count === frames.length) return previous.peaks

  const peaks = previous?.peaks.slice() ?? []
  for (let i = previous?.count ?? 0; i < frames.length; i++) {
    const frame = frames[i]
    const parts = loads(config, frame)
    for (let j = 0; j < parts.length; j++) {
      const { force } = parts[j]
      if (!peaks[j] || force > peaks[j].force) peaks[j] = { force, time: frame.time }
    }
  }
  cache.set(frames, { config, count: frames.length, peaks })
  return peaks
}
