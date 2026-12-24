import type { Frame } from '../types.ts'

type Extrema = { low: number; high: number }
type Blocks = Record<number, Extrema[]>
const cache = new WeakMap<Frame[], { altitude: Blocks; speed: Blocks; g: Blocks }>()

// Recorder frames are append-only. Complete aligned blocks of 8, 64, 512, ...
// samples never change, even when the time scale or graph width changes.
function sample(frames: Frame[], columns: number, read: (f: Frame) => number, blocks: Blocks) {
  const indices: number[] = []
  const last = frames.length - 1
  if (last < 0) return { minimum: 0, peak: 0, indices }

  function extrema(start: number, end: number, limit = Infinity): Extrema {
    let low = start
    let high = start
    for (let i = start; i < end;) {
      let size = 1
      while (size < limit && i % (size * 8) === 0 && i + size * 8 <= end) size *= 8
      let min = i
      let max = i
      if (size > 1) {
        const level = (blocks[size] ??= [])
        const pair = (level[i / size] ??= extrema(i, i + size, size / 8))
        min = pair.low
        max = pair.high
      }
      if (read(frames[min]) < read(frames[low])) low = min
      if (read(frames[max]) > read(frames[high])) high = max
      i += size
    }
    return { low, high }
  }

  let peak = read(frames[0])
  let minimum = peak
  let start = 0
  for (let column = 1; column <= columns; column++) {
    const end = column === columns ? frames.length : Math.ceil((column * last) / columns)
    const { low, high } = extrema(start, end)
    minimum = Math.min(minimum, read(frames[low]))
    peak = Math.max(peak, read(frames[high]))
    if (column === 1 && low !== 0 && high !== 0) indices.push(0)
    indices.push(Math.min(low, high))
    if (low !== high) indices.push(Math.max(low, high))
    start = end
  }
  if (indices.at(-1) !== last) indices.push(last)
  return { minimum, peak, indices }
}

// For signed overviews all three curves share the same zero line, while
// each is scaled by its own greatest magnitude. SVG y increases downward.
export function traceY(minimum: number, peak: number, signed: boolean) {
  const limit = Math.max(-minimum, peak)
  const zero = signed ? 50 : 100
  // Never amplify floating point residue into a full-height curve. The
  // original measurements remain available in the recorder and export.
  if (limit < 1e-9) return (_value: number) => zero
  return (value: number) => zero - (zero * value) / limit
}

export function niceInterval(approx: number) {
  const magnitude = 10 ** Math.floor(Math.log10(approx))
  return ([1, 2, 2.5, 5, 10].find((n) => n * magnitude >= approx) ?? 10) * magnitude
}

// Pressure changes can span a fraction of a hectopascal around 1013 hPa.
// Other charts include zero to show the magnitude relative to rest.
export function chartScale(minimum: number, peak: number, fitPressure = false) {
  const floor = fitPressure ? minimum : Math.min(0, minimum)
  const ceiling = fitPressure ? Math.max(floor + 0.04, peak) : Math.max(floor < 0 ? 0 : 0.01, peak)
  const step = niceInterval((ceiling - floor) / 4)
  const low = Math.floor(floor / step)
  const high = Math.ceil(ceiling / step)
  const rows = high - low
  const ticks = Array.from({ length: rows + 1 }, (_, i) => (low + i) * step)
  const fraction = (value: number) => (value - low * step) / (rows * step)
  return { ticks, fraction }
}

export function traces(frames: Frame[], width: number) {
  let saved = cache.get(frames)
  if (!saved) {
    saved = { altitude: {}, speed: {}, g: {} }
    cache.set(frames, saved)
  }
  const columns = Math.max(1, Math.min(frames.length - 1, Math.floor(width)))
  return {
    altitude: sample(frames, columns, (f) => f.position.y, saved.altitude),
    speed: sample(frames, columns, (f) => f.speed, saved.speed),
    g: sample(frames, columns, (f) => f.g, saved.g),
  }
}
