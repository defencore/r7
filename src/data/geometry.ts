import type { Fins } from '../types.ts'
import { child, density, num, value } from './xml.ts'

export function finPoints(node: Element): Fins['points'] | undefined {
  if (node.localName === 'freeformfinset') {
    const list = child(node, 'finpoints')?.children
    if (!list || list.length < 3 || list.length > 4096) throw new Error('Invalid freeform fin outline.')
    return [...list].map((point) => {
      const x = Number(point.getAttribute('x'))
      const y = Number(point.getAttribute('y'))
      if (!(Math.abs(x) < 100 && Math.abs(y) < 100)) throw new Error('Invalid fin coordinates.')
      return [x, y]
    })
  }
  const chord = num(node, 'rootchord')
  const span = num(node, 'height')
  if (node.localName === 'trapezoidfinset') {
    const sweep = num(node, 'sweeplength')
    return [
      [0, 0],
      [sweep, span],
      [sweep + num(node, 'tipchord'), span],
      [chord, 0],
    ]
  }
  if (node.localName === 'ellipticalfinset') {
    return Array.from({ length: 25 }, (_, i) => {
      const t = (i * Math.PI) / 24
      return [(chord * (1 - Math.cos(t))) / 2, i === 24 ? 0 : span * Math.sin(t)]
    })
  }
}

function area(points: Fins['points']) {
  return (
    Math.abs(
      points.reduce((sum, [x, y], i) => {
        const [u, v] = points[(i + 1) % points.length]
        return sum + x * v - y * u
      }, 0),
    ) / 2
  )
}

const disk = (r: number) => Math.PI * r * r
const annulus = (r: number, t: number) => disk(r) - disk(Math.max(0, r - t))

/** Estimate an un-overridden part's dry mass. OpenRocket generally stores
 * material densities and geometry instead of pre-calculated masses. */
export function estimateMass(
  node: Element,
  length: number,
  parentRadius: number,
  count: number,
  points?: Fins['points'],
) {
  if (child(node, 'overridemass')) return num(node, 'overridemass')
  if (child(node, 'mass')) return num(node, 'mass')
  const radius = num(node, 'radius', num(node, 'outerradius', parentRadius))
  const thickness = num(node, 'thickness', value(node, 'thickness') === 'filled' ? radius : 0.001)
  if (points) return density(node, 170) * area(points) * thickness * count
  switch (node.localName) {
    case 'nosecone':
    case 'transition': {
      const nose = node.localName === 'nosecone'
      const aft = num(node, 'aftradius', parentRadius)
      const fore = nose ? 0 : num(node, 'foreradius', parentRadius)
      const shape = value(node, 'shape')
      const filled = value(node, 'thickness') === 'filled' || value(node, 'filled') === 'true'
      // Thin cross-sections approximate the shell for varying nose profiles.
      let volume = 0
      for (let i = 0; i < 40; i++) {
        const x = (i + 0.5) / 40
        let f = x
        if (shape === 'ellipsoid') f = Math.sqrt(x * (2 - x))
        else if (shape === 'ogive' || shape === 'parabolic') f = x * (2 - x)
        else if (shape === 'powerseries') f = x ** num(node, 'shapeparameter', 0.5)
        const r = fore + f * (aft - fore)
        volume += ((filled ? disk(r) : annulus(r, thickness)) * length) / 40
      }
      for (const side of ['fore', 'aft']) {
        const r = num(node, side + 'shoulderradius')
        const t = num(node, side + 'shoulderthickness')
        volume += annulus(r, t) * num(node, side + 'shoulderlength')
        if (value(node, side + 'shouldercapped') === 'true') volume += disk(Math.max(0, r - t)) * t
      }
      return volume * density(node, 1050)
    }
    case 'parachute':
      return (
        density(node, 0.067) * disk(num(node, 'diameter') / 2) +
        density(node, 0.0018, 'linematerial') * num(node, 'linecount') * num(node, 'linelength')
      )
    case 'streamer':
      return density(node, 0.067) * num(node, 'striplength') * num(node, 'stripwidth')
    case 'shockcord':
      return density(node, 0.0018) * num(node, 'cordlength')
    case 'bulkhead':
    case 'centeringring':
    case 'engineblock': {
      const inner = num(node, 'innerradius', node.localName === 'bulkhead' ? 0 : radius * 0.6)
      return density(node, 680) * length * (disk(radius) - disk(inner)) * count
    }
    case 'launchlug':
    case 'innertube':
    case 'tubefinset':
    case 'bodytube':
    case 'tubecoupler':
      return density(node, 680) * length * annulus(radius, thickness) * count
    case 'railbutton':
      return (
        density(node, 1100) * num(node, 'totalheight') * disk(num(node, 'outerdiameter') / 2) * count
      )
    default:
      return 0
  }
}
