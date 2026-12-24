import { Matrix4, Vector4 } from 'three'
import type { Forecast, ForecastPoint } from '../flight/forecast'
import { norm, sub } from '../physics/vector.ts'
import type { CameraRig } from './camera'
import { type LabelLayout, meters } from './targetLabels.ts'

export const prediction = '#53e8ff'
export const drift = '#ffd264'
export const timeColors = ['#ff5353', '#ffd43b', '#42e58e'] as const

type Marker = { x: number; y: number; seconds: number; position: ForecastPoint }
type Circle = Marker & { cx: number; cy: number; r: number }
type Link = { from: Circle; to: Circle; distance: number; strength: number }
type Size = 'scene' | 'large' | 'small'

// Nearby samples can project to a single pixel, especially on the minimap.
// Keep a dot at the true position and fan the circles out on short leaders.
export function markerLayout(
  marks: Marker[],
  mode: Size,
  width: number,
  height: number,
  placed: Pick<Circle, 'cx' | 'cy' | 'r'>[] = [],
  rocket: Circle[] = [],
): Circle[] {
  const r = mode === 'scene' ? 9 : mode === 'large' ? 7 : 3
  const gap = 2 * r + 3
  const overlaps = (x: number, y: number, radius: number) =>
    placed.some((p) => Math.hypot(x - p.cx, y - p.cy) < radius + p.r + 3)
  const crowded = marks.filter(
    (a) => overlaps(a.x, a.y, r) || marks.some((b) => a !== b && Math.hypot(a.x - b.x, a.y - b.y) < gap),
  )
  if (!crowded.length) return marks.map((p) => ({ ...p, cx: p.x, cy: p.y, r }))

  const first = crowded[0],
    last = crowded[crowded.length - 1]
  // Align crowded balloon labels with the rocket's time order so the
  // connectors don't cross just because the two paths run opposite ways.
  const start = rocket.find((m) => m.seconds === first.seconds)
  const end = rocket.find((m) => m.seconds === last.seconds)
  const dx = start && end ? end.cx - start.cx : last.x - first.x,
    dy = start && end ? end.cy - start.cy : last.y - first.y
  const vertical = Math.abs(dy) > Math.abs(dx)
  const direction = (vertical ? dy : dx) < 0 ? -1 : 1
  const radius = mode === 'scene' ? 7 : mode === 'large' ? 6 : 2.8
  const spacing = 2 * radius + 2.5
  const half = ((crowded.length - 1) * spacing) / 2
  const offset = mode === 'small' ? 16 : 26
  const fit = (v: number, limit: number, pad: number) => Math.min(limit - pad, Math.max(pad, v))
  const x = (first.x + last.x) / 2,
    y = (first.y + last.y) / 2
  // Try both sides, then slide the row along the track to clear other labels.
  let result: Circle[] = []
  for (let row = 0; row < 4; row++) {
    const across = offset + row * gap
    for (const slide of [0, spacing, -spacing])
      for (const shift of [across, -across]) {
        const cx = vertical ? fit(x + shift, width, r) : fit(x + slide, width, half + r)
        const cy = vertical ? fit(y + slide, height, half + r) : fit(y - shift, height, r)
        result = marks.map((p) => {
          const i = crowded.indexOf(p)
          if (i === -1) return { ...p, cx: p.x, cy: p.y, r }
          const along = direction * (i * spacing - half)
          return { ...p, cx: vertical ? cx : cx + along, cy: vertical ? cy + along : cy, r: radius }
        })
        if (
          result.every(
            (a) =>
              !overlaps(a.cx, a.cy, a.r) &&
              result.every((b) => a === b || Math.hypot(a.cx - b.cx, a.cy - b.cy) >= a.r + b.r + 2),
          )
        )
          return result
      }
  }
  return result
}

export function forecastMarkers(
  mode: Size,
  width: number,
  height: number,
  rocket: Marker[],
  balloons: Marker[][],
  diamonds: LabelLayout['diamonds'] = [],
) {
  const rocketCircles = markerLayout(rocket, mode, width, height, diamonds)
  const marks = [...rocketCircles]
  const links: Link[] = []
  for (let i = balloons.length - 1; i >= 0; i--) {
    const circles = markerLayout(
      balloons[i],
      mode,
      width,
      height,
      [...diamonds, ...marks],
      rocketCircles,
    )
    marks.push(...circles)
    for (const to of circles) {
      const from = rocketCircles.find((m) => m.seconds === to.seconds)
      if (!from) continue
      // Use the true 3D gap even when labels are offset or the map hides altitude.
      const distance = norm(sub(from.position, to.position))
      links.push({ from, to, distance, strength: 1 / (1 + distance / 120) })
    }
  }
  // Draw the closest pairs last so they stay clear where links cross.
  links.sort((a, b) => a.strength - b.strength)
  return { marks, links }
}

export function distanceLabels(
  links: Link[],
  mode: Size,
  layout: LabelLayout,
  measure: (text: string) => number,
) {
  const small = mode === 'small'
  const labels = []
  // Give the closest links first choice of space. Slide the text along the
  // segment, then try a short callout if the circles are almost touching.
  for (let i = links.length - 1; i >= 0; i--) {
    const { from, to, distance } = links[i]
    const text = meters(distance, small)
    const rx = Math.ceil(measure(text) / 2) + (small ? 2 : 4)
    const ry = small ? 6 : 9
    const mx = (from.cx + to.cx) / 2
    const my = (from.cy + to.cy) / 2
    const dx = to.cx - from.cx
    const dy = to.cy - from.cy
    const fractions = [0, -0.16, 0.16, -0.3, 0.3]
    const candidates = fractions.map((t) => ({ x: mx + t * dx, y: my + t * dy }))
    for (const step of [1, 2]) {
      const sx = step * (rx + 12)
      const sy = step * (ry + 12)
      for (const side of [-1, 1]) {
        candidates.push({ x: mx, y: my + side * sy }, { x: mx + side * sx, y: my })
        for (const dir of [-1, 1]) candidates.push({ x: mx + dir * sx, y: my + side * sy })
      }
    }
    for (const [index, { x, y }] of candidates.entries()) {
      const box = { x, y, rx, ry }
      if (!layout.place(box)) continue
      const leader = index < fractions.length ? null : { mx, my }
      labels.push({ ...box, text, color: timeColors[from.seconds - 1], leader })
      break
    }
  }
  return labels
}

export function drawMarkers(
  c: CanvasRenderingContext2D,
  mode: Size,
  layout: LabelLayout,
  rocket: Marker[],
  balloons: Marker[][],
) {
  const { marks, links } = forecastMarkers(
    mode,
    layout.width,
    layout.height,
    rocket,
    balloons,
    layout.diamonds,
  )
  if (!marks.length) return
  for (const { cx, cy, r } of marks) layout.occupied.push({ x: cx, y: cy, rx: r, ry: r })
  c.save()
  c.setLineDash([])
  for (const { from, to, strength } of links) {
    const lineWidth = (mode === 'small' ? 1 : 1.5) + strength
    c.beginPath()
    c.moveTo(from.cx, from.cy)
    c.lineTo(to.cx, to.cy)
    c.globalAlpha = 0.18 + 0.62 * strength
    c.strokeStyle = '#0a1b31'
    c.lineWidth = lineWidth + 1.5
    c.stroke()
    c.globalAlpha = 0.24 + 0.76 * strength
    c.strokeStyle = timeColors[from.seconds - 1]
    c.lineWidth = lineWidth
    c.stroke()
  }
  c.globalAlpha = 1
  c.strokeStyle = '#0a1b31'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  for (const { x, y, cx, cy, seconds } of marks) {
    if (x === cx && y === cy) continue
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(cx, cy)
    c.lineWidth = 1.4
    c.stroke()
    c.beginPath()
    c.arc(x, y, 1.9, 0, 2 * Math.PI)
    c.fillStyle = timeColors[seconds - 1]
    c.fill()
    c.lineWidth = 1
    c.stroke()
  }
  if (links.length) {
    c.font = `800 ${mode === 'small' ? 9 : 12}px "DM Sans Variable", sans-serif`
    const labels = distanceLabels(links, mode, layout, (s) => c.measureText(s).width)
    c.lineWidth = 1.3
    for (const { x, y, leader, color } of labels) {
      if (!leader) continue
      c.beginPath()
      c.moveTo(leader.mx, leader.my)
      c.lineTo(x, y)
      c.strokeStyle = color
      c.stroke()
    }
    for (const { x, y, rx, ry, color, text } of labels) {
      c.beginPath()
      c.roundRect(x - rx, y - ry, 2 * rx, 2 * ry, 4)
      c.fillStyle = '#0a1b31ed'
      c.fill()
      c.strokeStyle = color
      c.stroke()
      c.fillStyle = '#fff'
      c.fillText(text, x, y + 0.5)
    }
    c.strokeStyle = '#0a1b31'
  }
  for (const { cx, cy, r, seconds } of marks) {
    c.beginPath()
    c.arc(cx, cy, r, 0, 2 * Math.PI)
    c.fillStyle = timeColors[seconds - 1]
    c.fill()
    c.lineWidth = r < 4 ? 1.2 : 1.7
    c.stroke()
    if (r >= 6) {
      c.font = `800 ${r + 3}px "DM Sans Variable", sans-serif`
      c.fillStyle = '#091a2d'
      c.fillText(String(seconds), cx, cy + 0.5)
    }
  }
  c.restore()
}

// Chevrons are spaced in screen pixels, so zooming never stretches a symbol.
export class ForecastLine {
  private mode: Size
  private path = new Path2D()
  private arrows = new Path2D()
  readonly markers: Marker[] = []
  private size: number
  private spacing: number
  private next: number
  private x = NaN
  private y = NaN
  constructor(mode: Size) {
    this.mode = mode
    this.size = mode === 'scene' ? 6 : mode === 'large' ? 5 : 3.5
    this.spacing = mode === 'scene' ? 90 : mode === 'large' ? 65 : 42
    this.next = mode === 'scene' ? 24 : mode === 'large' ? 18 : 12
  }
  segment(x: number, y: number, tx: number, ty: number) {
    if (Math.abs(this.x - x) > 0.01 || Math.abs(this.y - y) > 0.01 || Number.isNaN(this.x)) {
      this.path.moveTo(x, y)
    }
    this.path.lineTo(tx, ty)
    this.x = tx
    this.y = ty
    const dx = tx - x,
      dy = ty - y
    const distance = Math.hypot(dx, dy)
    if (!distance) return
    for (; this.next <= distance; this.next += this.spacing) {
      const ax = x + (dx * this.next) / distance,
        ay = y + (dy * this.next) / distance
      const u = (dx * this.size) / distance,
        v = (dy * this.size) / distance
      this.arrows.moveTo(ax - u + 0.7 * v, ay - v - 0.7 * u)
      this.arrows.lineTo(ax, ay)
      this.arrows.lineTo(ax - u - 0.7 * v, ay - v + 0.7 * u)
    }
    this.next -= distance
  }
  draw(c: CanvasRenderingContext2D, color: string) {
    const width = this.mode === 'small' ? 1.7 : 2.2
    const dash = this.mode === 'small' ? [5, 5] : color === drift ? [5, 6] : [9, 7]
    c.save()
    c.lineCap = c.lineJoin = 'round'
    for (const path of [this.path, this.arrows]) {
      c.setLineDash(path === this.path ? dash : [])
      c.strokeStyle = '#102641ce'
      c.lineWidth = width + 2
      c.stroke(path)
      c.strokeStyle = color
      c.lineWidth = width
      c.stroke(path)
    }
    c.restore()
  }
}

// Clip before the perspective divide. A segment crossing behind a mounted
// camera must stop at the edge of the view, not streak across the screen.
export function clipSegment(
  a: Vector4,
  b: Vector4,
  width: number,
  height: number,
  line: Pick<ForecastLine, 'segment'>,
) {
  let start = 0,
    end = 1
  for (const axis of ['x', 'y', 'z'] as const) {
    for (const sign of [-1, 1]) {
      const p = a.w + sign * a[axis],
        q = b.w + sign * b[axis]
      if (p < 0 && q < 0) return
      if (p < 0) start = Math.max(start, p / (p - q))
      if (q < 0) end = Math.min(end, p / (p - q))
    }
  }
  if (start >= end) return
  const aw = a.w + (b.w - a.w) * start,
    bw = a.w + (b.w - a.w) * end
  if (aw <= 0 || bw <= 0) return
  const dx = b.x - a.x,
    dy = b.y - a.y
  line.segment(
    ((1 + (a.x + dx * start) / aw) * width) / 2,
    ((1 - (a.y + dy * start) / aw) * height) / 2,
    ((1 + (a.x + dx * end) / bw) * width) / 2,
    ((1 - (a.y + dy * end) / bw) * height) / 2,
  )
}

export function drawForecast(
  c: CanvasRenderingContext2D,
  rig: CameraRig,
  paths: Forecast,
  layout: LabelLayout,
) {
  const camera = rig.camera
  const matrix = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const a = new Vector4(),
    b = new Vector4()
  function trace(points: readonly ForecastPoint[], color: string) {
    if (points.length < 2) return []
    const line = new ForecastLine('scene')
    for (const [i, p] of points.entries()) {
      b.set(p.x, p.y, p.z, 1).applyMatrix4(matrix)
      if (i) clipSegment(a, b, rig.width, rig.height, line)
      if (p.secondsAhead && b.w > 0 && Math.max(Math.abs(b.x), Math.abs(b.y), Math.abs(b.z)) <= b.w)
        line.markers.push({
          x: ((1 + b.x / b.w) * rig.width) / 2,
          y: ((1 - b.y / b.w) * rig.height) / 2,
          seconds: p.secondsAhead,
          position: p,
        })
      a.copy(b)
    }
    line.draw(c, color)
    return line.markers
  }
  const balloons = paths.balloons.map((balloon) => trace(balloon.points, drift))
  const rocket = trace(paths.rocket, prediction)
  drawMarkers(c, 'scene', layout, rocket, balloons)
}
