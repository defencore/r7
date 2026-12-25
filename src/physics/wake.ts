import type { FinAxes, FinWake, Fins } from '../types.ts'
import type { airframe } from './airframe.ts'
import { section } from './flaps.ts'

type Geometry = ReturnType<typeof airframe>
type Blade = Geometry['blades'][number]

// Chord-weighted strips allow a small forward fin to cover just the inner
// part of a swept rear fin. The outline and processing order never depend
// on the stick inputs, servo state or which fins have since detached.
function profile(fin: Fins, root: number) {
  const span = fin.points.reduce((max, point) => Math.max(max, point[1]), 0)
  const strips = []
  let sum = 0
  for (let i = 0; i < 8; ++i) {
    const height = span * ((i + 0.5) / 8)
    const { front, back } = section(fin, height)
    if (!(back > front)) continue
    sum += back - front
    strips.push({ radius: root + height, weight: back - front })
  }
  for (const strip of strips) strip.weight /= sum
  return { root, tip: root + span, chord: sum / 8, strips }
}

function layout(geometry: Geometry, root: number) {
  const profiles = geometry.stations.map(({ fin }) => profile(fin, root))
  const blades = [...geometry.blades].sort((a, b) => a.offset - b.offset)
  const seams = new Map(geometry.flaps.map(({ moving, fixed }) => [moving, fixed.fin]))
  return { profiles, blades, seams, last: blades.at(-1)?.offset ?? 0 }
}
const layouts = new WeakMap<Blade[], ReturnType<typeof layout>>()

type Source = { blade: Blade; loss: number; turn: number }

// A quasi-steady, bounded wake model for the simulator. All coefficients
// below are illustrative. One interval owns the sources and readings,
// including when a ground-contact probe repeats part of a step.
export class WakeStep {
  private readonly layout: ReturnType<typeof layout>
  private readonly sources: Source[] = []
  readings?: Record<string, FinWake>

  constructor(geometry: Geometry, root: number) {
    let entry = layouts.get(geometry.blades)
    if (!entry) {
      entry = layout(geometry, root)
      layouts.set(geometry.blades, entry)
    }
    this.layout = entry
  }

  get blades() {
    return this.layout.blades
  }

  shed(blade: Blade, incidence: number, efficiency: number) {
    if (blade.offset >= this.layout.last || Math.abs(incidence) < 1e-10) return
    // Separated flow has a larger pressure deficit and less coherent turning.
    // Use the continuous response so crossing the stall threshold is smooth.
    const loss = incidence ** 2 * (1 - 0.5 * efficiency)
    const turn = -0.12 * incidence * efficiency
    this.sources.push({ blade, loss, turn })
  }

  receive(blade: Blade, forward: number, down: number, right: number, rate: FinAxes, center: number) {
    if (!this.sources.length || forward <= 0) return
    const target = this.layout.profiles[blade.stationIndex]
    const seam = this.layout.seams.get(blade.fin)
    let pressureRatio = 1,
      turn = 0
    for (const source of this.sources) {
      const front = source.blade
      const distance = blade.offset - front.offset
      const panel = this.layout.profiles[front.stationIndex]
      // A contiguous trailing edge is part of the same surface. Two blades
      // in one ring or at the same axial station cannot shadow each other.
      const gap = distance - (panel.chord + target.chord) / 2
      if (gap <= 0 || !panel.chord || front.fin === seam) continue
      const transit = distance / forward
      // Trace each receiving strip upstream, including transverse drift
      // and the change in bank while the flow crosses the gap.
      const angle = front.angle - rate.roll * transit
      const sin = Math.sin(angle),
        cos = Math.cos(angle)
      const arm = 0.5 * (front.offset + blade.offset) - center
      const d = (down - rate.pitch * arm) * transit
      const r = (right - rate.yaw * arm) * transit
      const radialShift = d * cos - r * sin
      const normalShift = d * sin + r * cos
      const alignment = cos * blade.cos + sin * blade.sin
      const across = sin * blade.cos - cos * blade.sin
      const width = 0.12 * panel.chord + 0.04 * gap
      let overlap = 0
      for (const strip of target.strips) {
        const radial = strip.radius * alignment + radialShift
        const edge = Math.max(0, radial - panel.tip, panel.root - radial)
        const normal = strip.radius * across + normalShift
        const radius2 = (normal ** 2 + edge ** 2) / width ** 2
        if (radius2 < 1) overlap += strip.weight * (1 - radius2) ** 2
      }
      if (!overlap) continue
      const recovery = 1 / (1 + gap / (4 * panel.chord))
      const weight = overlap * recovery * Math.min(1, forward ** 2)
      pressureRatio *= 1 - weight * source.loss
      // The turned flow is shared with the air crossing the receiver.
      // Its mean velocity change must dilute across a longer rear chord.
      // Otherwise a short strip can drive the entire rear panel at full
      // strength, with an induced force larger than the source load.
      const share = panel.chord / (panel.chord + target.chord)
      turn += weight * share * alignment * source.turn
    }
    if (pressureRatio >= 1 - 1e-12 && Math.abs(turn) < 1e-12) return
    // Bound overlapping wakes and rotate the local stream in the chord
    // plane. Store the passive velocity increment separately from the
    // pressure ratio so a centered blade can still react to turned air.
    const angle = Math.max(-0.25, Math.min(0.25, turn))
    const normal = down * blade.sin + right * blade.cos
    const result = {
      pressureRatio: Math.max(0.1, pressureRatio),
      angle: (angle * 180) / Math.PI,
      normal: forward * Math.sin(angle) + normal * (Math.cos(angle) - 1),
    }
    this.readings ??= {}
    this.readings[blade.key] = result
    return result
  }
}
