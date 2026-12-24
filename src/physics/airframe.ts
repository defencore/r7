import type { Config, Fins, Frame, Rocket, Vec } from '../types.ts'

export const G = 9.80665
export const gravity: Vec = { x: 0, y: -G, z: 0 }
// Below -1 km ASL the groundless simulator holds density fixed. This
// bounds the exponential atmosphere without limiting the vertical motion.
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

// Rough subsonic drag area in m². The body model combines base and nose
// pressure drag with skin friction. A supplied Cd overrides the estimate.
function estimate(rocket: Rocket) {
  const reference = (Math.PI * rocket.diameter ** 2) / 4
  const noseRatio = rocket.noseLength / rocket.diameter
  const nose = /ogive|haack|parabol/i.test(rocket.noseShape) ? 0.2 : 0.38
  const surface = Math.PI * rocket.diameter * (rocket.length - 0.35 * rocket.noseLength)
  const finAreas = new Map(rocket.fins.map((fin) => [fin.id, planform(fin)]))
  const finArea = [...finAreas.values()].reduce((sum, area) => sum + area, 0)
  const pressure = reference * (0.26 + nose / (1 + noseRatio))
  const skin = surface * 0.0035 + finArea * 0.009
  const dragArea = rocket.cd !== undefined ? rocket.cd * reference : pressure + skin
  // Preserve the proportions when an imported Cd overrides total drag.
  const ratio = dragArea / (pressure + skin || 1)
  const finDragPerArea = ratio * 0.009
  const bodyArea = Math.max(0, dragArea - finDragPerArea * finArea)
  const exterior = rocket.parts.filter((p) => ['nosecone', 'bodytube', 'transition'].includes(p.type))
  const length = exterior.reduce((sum, p) => sum + p.length, 0)
  const partDragAreas = new Map(exterior.map((p) => [p.id, length ? (bodyArea * p.length) / length : 0]))
  for (const [id, area] of finAreas) partDragAreas.set(id, area * finDragPerArea)

  const hinges = rocket.fins
    .filter((fin) => fin.freeform)
    .flatMap((fin) => {
      const area = (finAreas.get(fin.id) ?? 0) / fin.count
      // For 3+ uniformly spaced fins the squared projections onto either
      // lateral axis sum to count/2. A single fin or pair has just one axis.
      const projectedArea = area * (fin.count >= 3 ? 2 : 1)
      return Array.from({ length: fin.count }, (_, i) => ({
        fin,
        index: i + 1,
        angle: fin.rotation + (i * 2 * Math.PI) / fin.count,
        projectedArea,
      }))
    })
  return { finAreas, dragArea, partDragAreas, hinges }
}
const cache = new WeakMap<Rocket, ReturnType<typeof estimate>>()

export function airframe(config: Config) {
  const { rocket } = config
  let geometry = cache.get(rocket)
  if (!geometry) {
    geometry = estimate(rocket)
    cache.set(rocket, geometry)
  }
  const selected = (fin: Fins) =>
    config.control !== 'off' && fin.freeform && config.finIds.includes(fin.id)
  let controlArea = 0
  for (const fin of rocket.fins) {
    if (selected(fin)) controlArea += geometry.finAreas.get(fin.id) ?? 0
  }
  return { ...geometry, controlArea, selected }
}

export function canopyArea(config: Config, frame: Frame, time: number) {
  if (!frame.main && !frame.drogue) return 0
  const chute = frame.main ? config.main : config.drogue
  const fill = Math.min(1, Math.max(0, (time - (frame.deployedAt ?? 0)) / 0.4))
  return (1.5 * Math.PI * (chute.diameter * fill) ** 2) / 4
}
