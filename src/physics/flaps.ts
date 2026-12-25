import type { Fins } from '../types.ts'

type Panel = { fin: Fins; area: number; offset: number; radius: number }
export type Flap = { moving: Fins; fixed: Panel; share: number }

// An OpenRocket outline has no hinge relationship. Look for a continuous
// seam between two panels, allowing small rounding gaps or overlaps.
export function section(fin: Fins, height: number) {
  const { points, offset } = fin
  let front = Infinity,
    back = -Infinity
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i]
    const [u, v] = points[(i + 1) % points.length]
    if (y > height === v > height) continue
    const station = offset + x + ((height - y) * (u - x)) / (v - y)
    front = Math.min(front, station)
    back = Math.max(back, station)
  }
  return { front, back }
}

// Compute the outline intersections once per design, independent of input,
// fin names, file order and the winding of each polygon.
export function findFlaps(stations: Panel[]): Flap[] {
  if (stations.length < 2) return []
  const panels = stations
    .filter((s) => s.area > 0)
    .map((panel) => {
      const { fin } = panel
      const span = fin.points.reduce((h, p) => Math.max(h, p[1]), 0)
      const sections = [0.05, 0.25, 0.5, 0.75, 0.95].map((f) => section(fin, f * span))
      return { ...panel, span, sections }
    })
  const pairs: Flap[] = []
  for (const rear of panels) {
    const moving = rear.fin
    if (!moving.freeform || !rear.span) continue
    const candidates = panels.filter((front) => {
      if (front.area <= rear.area || front.fin.count !== moving.count || front.offset >= rear.offset)
        return false
      const turns = ((moving.rotation - front.fin.rotation) * moving.count) / (2 * Math.PI)
      if (Math.abs(turns - Math.round(turns)) > 1e-5) return false
      const tolerance = Math.min(front.span, rear.span) * 0.025
      if (!tolerance || Math.abs(front.span - rear.span) > tolerance) return false
      return front.sections.every(({ back }, i) => Math.abs(back - rear.sections[i].front) <= tolerance)
    })
    if (candidates.length !== 1) continue
    const fixed = candidates[0]
    // R7 approximation: the effective area lies between the movable strip
    // alone and the whole outline. Attribute only the excess to the fixed
    // panel. A vanishing strip must have vanishing influence.
    const effective = Math.sqrt(rear.area * (rear.area + fixed.area))
    pairs.push({ moving, fixed, share: (effective - rear.area) / rear.area })
  }
  // Overlapping duplicate strips do not get to claim the same panel twice.
  return pairs.filter((pair) => !pairs.some((p) => p !== pair && p.fixed === pair.fixed))
}
