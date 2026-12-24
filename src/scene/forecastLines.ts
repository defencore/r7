import { Matrix4, Vector4 } from 'three'
import type { Forecast } from '../flight/forecast'
import type { Vec } from '../types'
import type { CameraRig } from './camera'

export const prediction = '#53e8ff'
export const drift = '#ffd264'

// Chevrons are spaced in screen pixels, so zooming never stretches a symbol.
type Size = 'scene' | 'large' | 'small'
export class ForecastLine {
  private mode: Size
  private path = new Path2D()
  private arrows = new Path2D()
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

export function drawForecast(c: CanvasRenderingContext2D, rig: CameraRig, paths: Forecast) {
  const camera = rig.camera
  const matrix = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const a = new Vector4(),
    b = new Vector4()
  function trace(points: readonly Vec[], color: string) {
    if (points.length < 2) return
    const line = new ForecastLine('scene')
    for (const [i, p] of points.entries()) {
      b.set(p.x, p.y, p.z, 1).applyMatrix4(matrix)
      if (i) clipSegment(a, b, rig.width, rig.height, line)
      a.copy(b)
    }
    line.draw(c, color)
  }
  for (const balloon of paths.balloons) trace(balloon.points, drift)
  trace(paths.rocket, prediction)
}
