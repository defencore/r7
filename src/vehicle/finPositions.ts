import type { Config, Fins, Rocket } from '../types.ts'
import { noseLength } from '../physics/outline.ts'

// Keep the unmodified design behind each setup. Archived flights can share
// that design by ID even if their fin rows were in different places.
const originals = new WeakMap<Rocket, Rocket>()
export const originalRocket = (rocket: Rocket) => originals.get(rocket) ?? rocket

export function finShift(config: Config, fin: Fins) {
  const mm = config.finShiftMm?.[fin.id]
  return typeof mm === 'number' && Number.isFinite(mm) ? mm : 0
}

// The simulator renders a single body from the nose shoulder to the tail.
// A root can straddle several OpenRocket sections. Constrain its attached
// edge, leaving the swept tip free and an imported overhang resettable.
function limits(rocket: Rocket, fin: Fins) {
  const tolerance = Math.max(1e-7, ...fin.points.map(([, y]) => Math.abs(y) * 1e-4))
  const xs = fin.points.filter(([, y]) => Math.abs(y) <= tolerance).map(([x]) => x)
  // Some outlines have no two vertices at y=0. Fall back to the mounting
  // length the OpenRocket reader uses when placing the component.
  const root = Math.max(...xs) > Math.min(...xs) ? xs : [0, fin.points.at(-1)?.[0] ?? 0]
  const front = fin.offset + Math.min(...root)
  const back = fin.offset + Math.max(...root)
  const shoulder = noseLength(rocket)
  if (!(back > front) || back <= shoulder || front >= rocket.length) return { min: 0, max: 0 }
  // Zero remains selectable even if the original already projects past an end.
  return {
    min: Math.min(0, Math.ceil((shoulder - front) * 1000 - 1e-5)),
    max: Math.max(0, Math.floor((rocket.length - back) * 1000 + 1e-5)),
  }
}

const ranges = new WeakMap<Rocket, Map<string, { min: number; max: number }>>()
export function finLimits(rocket: Rocket, fin: Fins) {
  const base = originalRocket(rocket)
  let entries = ranges.get(base)
  if (!entries) {
    entries = new Map(base.fins.map((row) => [row.id, limits(base, row)]))
    ranges.set(base, entries)
  }
  return entries.get(fin.id) ?? { min: 0, max: 0 }
}

export function positionFins(
  rocket: Rocket,
  shifts?: Config['finShiftMm'],
): Pick<Config, 'rocket' | 'finShiftMm'> {
  const base = originalRocket(rocket)
  const moved = new Map<string, number>()
  for (const row of base.fins) {
    const n = shifts?.[row.id]
    if (!n || !Number.isFinite(n)) continue
    const { min, max } = finLimits(base, row)
    const mm = Math.max(min, Math.min(max, Math.round(n)))
    if (mm) moved.set(row.id, mm)
  }
  if (!moved.size) return { rocket: base, finShiftMm: undefined }
  function move<T extends Pick<Fins, 'id' | 'offset'>>(part: T): T {
    const mm = moved.get(part.id)
    return mm ? { ...part, offset: part.offset + mm / 1000 } : part
  }
  // R7 uses Fins for the mesh and airflow, and Part for component loads.
  const placed = { ...base, fins: base.fins.map(move), parts: base.parts.map(move) }
  originals.set(placed, base)
  return { rocket: placed, finShiftMm: Object.fromEntries(moved) }
}
