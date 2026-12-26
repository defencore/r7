import type { Config, FinFlowMap, FinWakeMap, Fins, Frame, Rocket, Vec } from '../types.ts'
import { hingePercent, hingePosition } from './outline.ts'
import { finCenter } from './inertia.ts'
import { finKey } from './fins.ts'
import { finSetLabels } from './finLabels.ts'
import { missing } from './airflow.ts'
import { findFlaps } from './flaps.ts'

export const G = 9.80665
export const gravity: Vec = { x: 0, y: -G, z: 0 }
// Replay only, through physics v9. Current flights use standardAir.
export const density = (altitude: number) => 1.225 * Math.exp(-Math.max(-1000, altitude) / 8500)

function planform(fin: Fins) {
  let twiceArea = 0
  for (let i = 0; i < fin.points.length; ++i) {
    const [x0, y0] = fin.points[i]
    const [x1, y1] = fin.points[(i + 1) % fin.points.length]
    twiceArea += x0 * y1 - y0 * x1
  }
  return (Math.abs(twiceArea) * fin.count) / 2
}

// Imported root endpoints can sit slightly off the body line. Allow 0.01%
// of the span for rounding, independent of vertex order and winding.
function rootLengths(fin: Fins, area: number) {
  const span = fin.points.reduce((max, [, r]) => Math.max(max, Math.abs(r)), 0)
  function length(tolerance: number) {
    let first = Infinity,
      last = -Infinity
    for (const [x, r] of fin.points) {
      if (Math.abs(r) >= tolerance) continue
      first = Math.min(first, x)
      last = Math.max(last, x)
    }
    return last > first ? last - first : Math.sqrt(area)
  }
  // v7 recordings used an absolute tolerance even for large outlines.
  return { chord: length(1e-7), rootChord: length(Math.max(1e-7, span * 1e-4)) }
}

// Rough subsonic drag area in m². The body model combines base and nose
// pressure drag with skin friction. A supplied Cd overrides the estimate.
function estimate(rocket: Rocket, percentages?: Config['hingePercent']) {
  const reference = (Math.PI * rocket.diameter ** 2) / 4
  const noseRatio = rocket.noseLength / rocket.diameter
  const nose = /ogive|haack|parabol/i.test(rocket.noseShape) ? 0.2 : 0.38
  const surface = Math.PI * rocket.diameter * (rocket.length - 0.35 * rocket.noseLength)
  const finAreas = new Map(rocket.fins.map((fin) => [fin.id, planform(fin)]))
  const finArea = [...finAreas.values()].reduce((sum, area) => sum + area, 0)
  const pressureDragArea = reference * (0.26 + nose / (1 + noseRatio))
  const skinDragArea = surface * 0.0035 + finArea * 0.009
  const estimatedArea = pressureDragArea + skinDragArea
  const dragArea = rocket.cd !== undefined ? rocket.cd * reference : estimatedArea
  // Preserve the proportions when an imported Cd overrides total drag.
  const ratio = dragArea / (estimatedArea || 1)
  const finDragPerArea = ratio * 0.009
  const bodyArea = Math.max(0, dragArea - finDragPerArea * finArea)
  const exterior = rocket.parts.filter((p) => ['nosecone', 'bodytube', 'transition'].includes(p.type))
  const length = exterior.reduce((sum, p) => sum + p.length, 0)
  const partDragAreas = new Map(exterior.map((p) => [p.id, length ? (bodyArea * p.length) / length : 0]))
  for (const [id, area] of finAreas) partDragAreas.set(id, area * finDragPerArea)

  const labels = finSetLabels(rocket.fins)
  // Upper bound on the extent in any direction, including fin deflection.
  let reach = rocket.length + rocket.diameter
  const blades = rocket.fins.flatMap((fin, stationIndex) => {
    const area = (finAreas.get(fin.id) ?? 0) / fin.count
    const center = finCenter(rocket, fin)
    const lengths = rootLengths(fin, area)
    const pivot = hingePosition(fin, percentages && hingePercent(fin, percentages))
    for (const [aft, span] of fin.points) {
      reach = Math.max(
        reach,
        Math.abs(rocket.length - fin.offset - pivot) +
          Math.abs(pivot - aft) +
          Math.abs(span) +
          rocket.diameter,
      )
    }
    // For 3+ uniformly spaced fins the squared projections onto either
    // lateral axis sum to count/2. A single fin or pair has just one axis.
    const projectedArea = area * (fin.count >= 3 ? 2 : 1)
    return Array.from({ length: fin.count }, (_, i) => {
      const angle = fin.rotation + (i * 2 * Math.PI) / fin.count
      return {
        fin,
        stationIndex,
        pivot,
        index: i + 1,
        key: finKey(fin.id, i + 1),
        label: labels.get(fin.id) ?? fin.name,
        angle,
        sin: Math.sin(angle),
        cos: Math.cos(angle),
        ...center,
        area,
        projectedArea,
        ...lengths,
      }
    })
  })
  const stations = rocket.fins.map((fin) => {
    const area = finAreas.get(fin.id) ?? 0
    const sin = Math.sin(fin.rotation)
    const cos = Math.cos(fin.rotation)
    // Second moments of blade normals select pitch/yaw response. Their
    // first moments give the imbalance that can roll a damaged set.
    return {
      fin,
      ...finCenter(rocket, fin),
      area,
      pitchArea: fin.count >= 3 ? area : area * sin ** 2,
      yawArea: fin.count >= 3 ? area : area * cos ** 2,
      crossArea: fin.count >= 3 ? 0 : area * sin * cos,
      wakePitch: 0,
      wakeYaw: 0,
      wakeRoll: 0,
      pitchSum: fin.count === 1 ? area * sin : 0,
      yawSum: fin.count === 1 ? area * cos : 0,
    }
  })
  // First moment of the same effective drag areas used for attachment loads.
  let dragMoment = 0
  for (const part of exterior) {
    dragMoment += (partDragAreas.get(part.id) ?? 0) * (part.offset + part.length / 2)
  }
  for (const { fin, offset } of stations) dragMoment += (partDragAreas.get(fin.id) ?? 0) * offset
  const dragCenter = dragArea ? dragMoment / dragArea : rocket.length / 2
  const sparse = rocket.fins.some((fin) => fin.count < 3)
  return {
    finAreas,
    reach,
    dragArea,
    partDragAreas,
    blades,
    hinges: blades.filter((blade) => blade.fin.freeform),
    stations,
    dragCenter,
    sparse,
    flaps: findFlaps(stations),
  }
}
// Setups and recordings can share a rocket while using different hinge positions.
const cache = new WeakMap<
  Rocket | NonNullable<Config['hingePercent']>,
  { rocket: Rocket; geometry: ReturnType<typeof estimate> }
>()

export function airframe(config: Config) {
  const { rocket, hingePercent } = config
  const key = hingePercent ?? rocket
  let entry = cache.get(key)
  if (!entry || entry.rocket !== rocket) {
    entry = { rocket, geometry: estimate(rocket, hingePercent) }
    cache.set(key, entry)
  }
  const { geometry } = entry
  const selected = (fin: Fins) =>
    config.control !== 'off' && fin.freeform && config.finIds.includes(fin.id)
  let controlArea = 0
  for (const fin of rocket.fins) {
    if (selected(fin)) controlArea += geometry.finAreas.get(fin.id) ?? 0
  }
  return { ...geometry, finRouting: config.finRouting, controlArea, selected, dragPitch: 0, dragYaw: 0 }
}

export function activeFlaps(geometry: ReturnType<typeof airframe>, version: number) {
  if (version < 12 || !geometry.flaps.length) return
  const pairs = geometry.flaps.filter(
    ({ moving, fixed }) => geometry.selected(moving) && !geometry.selected(fixed.fin),
  )
  return pairs.length ? pairs : undefined
}

// Only rebuild the affected areas on frames with separation or blade loss.
// The baseline geometry stays immutable for forecasts, replay and new flights.
export function withFlow(
  base: ReturnType<typeof airframe>,
  flow: FinFlowMap | undefined,
  // Without an interval time, show only the blades still attached at the cursor.
  time: number | undefined,
  finReference?: number,
  wake?: FinWakeMap,
) {
  // A pending overload alone has no effect on the intact aerodynamic model.
  if (!wake && (!flow || !Object.values(flow).some((state) => state.stalled || state.detached)))
    return base
  const partDragAreas = new Map(base.partDragAreas)
  const finAreas = new Map(base.finAreas)
  let { controlArea, dragArea, dragPitch, dragYaw } = base
  const stations = base.stations.map((s) => ({ ...s }))
  let moment = base.dragCenter * dragArea
  const blades = base.blades.filter((h) => {
    const state = flow?.[h.key]
    const trail = wake?.[h.key]
    if (!state && !trail) return true
    const lost = missing(state, time)
    const id = h.fin.id
    // Baseline Cd is for the whole intact vehicle. Only the extra drag
    // from flow separation uses the local wake pressure.
    const change = lost ? -(base.partDragAreas.get(id) ?? 0) / h.fin.count : (state?.extraDragArea ?? 0)
    partDragAreas.set(id, (partDragAreas.get(id) ?? 0) + change)
    dragArea += change
    moment += change * h.offset
    // Drag on an asymmetric set also has a radial lever.
    const radial = finReference === undefined ? -h.radius : h.radius
    dragPitch += change * radial * h.cos
    dragYaw -= change * radial * h.sin
    const effectiveness = lost ? 0 : (state?.efficiency ?? 1) * (trail?.pressureRatio ?? 1)
    const reduction = h.area * (1 - effectiveness)
    finAreas.set(id, Math.max(0, (finAreas.get(id) ?? 0) - reduction))
    const station = stations[h.stationIndex]
    station.area = finAreas.get(id)!
    if (trail) {
      // A turned stream applies a normal load even on a fixed fin. Keep
      // its first moments for the same translation and rotation solves.
      const bias = h.projectedArea * effectiveness * trail.normal
      station.wakePitch += bias * h.sin
      station.wakeYaw += bias * h.cos
      station.wakeRoll += bias * h.radius
    }
    const lostProjection = h.projectedArea * (1 - effectiveness)
    station.pitchArea = Math.max(0, station.pitchArea - lostProjection * h.sin ** 2)
    station.yawArea = Math.max(0, station.yawArea - lostProjection * h.cos ** 2)
    station.crossArea -= lostProjection * h.sin * h.cos
    station.pitchSum -= lostProjection * h.sin
    station.yawSum -= lostProjection * h.cos
    if (base.selected(h.fin)) controlArea -= reduction
    return !lost
  })
  const dragCenter = dragArea > 0 ? moment / dragArea : base.dragCenter
  return {
    ...base,
    partDragAreas,
    finAreas,
    dragArea,
    dragCenter,
    dragPitch,
    dragYaw,
    controlArea: controlArea > 1e-12 ? controlArea : 0,
    blades,
    hinges: blades.filter((blade) => blade.fin.freeform),
    stations,
  }
}

// Scale the distributed airframe drag consistently, leaving the canopy
// independent. A single blade also has a radial drag arm before any loss.
export function withAirDrag(
  base: ReturnType<typeof airframe>,
  geometry: ReturnType<typeof airframe>,
  factor: number,
) {
  if (factor === 1 && !base.sparse) return geometry
  let { dragPitch, dragYaw } = geometry
  if (base.sparse) {
    for (const { fin, radius } of base.stations) {
      if (fin.count !== 1) continue
      const moment = (base.partDragAreas.get(fin.id) ?? 0) * radius
      dragPitch += moment * Math.cos(fin.rotation)
      dragYaw -= moment * Math.sin(fin.rotation)
    }
  }
  return {
    ...geometry,
    dragArea: geometry.dragArea * factor,
    dragPitch: dragPitch * factor,
    dragYaw: dragYaw * factor,
  }
}

export function canopyFill(frame: Frame, time: number) {
  if (!frame.main && !frame.drogue) return 0
  return Math.min(1, Math.max(0, (time - (frame.deployedAt ?? 0)) / 0.4))
}

export function canopyArea(config: Config, frame: Frame, time: number) {
  if (!frame.main && !frame.drogue) return 0
  const chute = frame.main ? config.main : config.drogue
  const fill = canopyFill(frame, time)
  return (1.5 * Math.PI * (chute.diameter * fill) ** 2) / 4
}
