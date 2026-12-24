import type { TargetReading } from '../flight/forecast'
import { targetPosition } from '../flight/models.ts'
import type { Vec } from '../types'

type Box = { x: number; y: number; rx: number; ry: number }
type Anchor = { x: number; y: number; radius: number; reading: TargetReading }
export type LeadPoint = { reading: TargetReading; position: Vec; seconds: number }

// All dimensions are in CSS pixels, including the reserved half-widths and
// half-heights of the time circles, distance labels and balloon readouts.
export class LabelLayout {
  readonly width: number
  readonly height: number
  readonly occupied: Box[] = []
  readonly diamonds: { cx: number; cy: number; r: number }[] = []

  constructor(width: number, height: number) {
    this.width = width
    this.height = height
  }

  place(box: Box) {
    const { x, y, rx, ry } = box
    if (x < rx + 1 || x > this.width - rx - 1 || y < ry + 1 || y > this.height - ry - 1) return false
    if (
      this.occupied.some((b) => Math.abs(x - b.x) < rx + b.rx + 2 && Math.abs(y - b.y) < ry + b.ry + 2)
    )
      return false
    this.occupied.push(box)
    return true
  }
}

export function meters(distance: number, compact = false) {
  const value = distance < 10 ? distance.toFixed(1) : Math.round(distance)
  return value + (compact ? 'm' : ' m')
}

function seconds(time: number | null) {
  if (time === null) return '—'
  return time < 100 ? time.toFixed(1) + ' s' : Math.round(time) + ' s'
}

export function leadPoints(readings: readonly TargetReading[], time: number): LeadPoint[] {
  const points: LeadPoint[] = []
  for (const reading of readings) {
    if (reading.lead) points.push({ reading, ...reading.lead })
    else if (reading.closestSeconds !== null) {
      // A dashed diamond shows where the balloon will be at closest approach
      // when the forecast does not give a reachable lead point.
      const seconds = reading.closestSeconds
      points.push({ reading, seconds, position: targetPosition(reading.target, time + seconds) })
    }
  }
  return points
}

export function projectLeads(
  layout: LabelLayout,
  points: LeadPoint[],
  project: (position: Vec) => { x: number; y: number; visible: boolean },
  small = false,
) {
  const r = small ? 6 : 13
  return points.flatMap((point) => {
    const { x, y, visible } = project(point.position)
    if (!visible || x < 0 || y < 0 || x > layout.width || y > layout.height) return []
    layout.occupied.push({ x, y, rx: r, ry: r })
    layout.diamonds.push({ cx: x, cy: y, r })
    return [{ ...point, x, y, radius: r }]
  })
}

export function drawLeadPoints(
  c: CanvasRenderingContext2D,
  layout: LabelLayout,
  points: ReturnType<typeof projectLeads>,
) {
  if (!points.length) return
  c.save()
  c.lineJoin = 'round'
  c.font = '800 11px "DM Sans Variable", sans-serif'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  for (const point of points) {
    const { x, y, radius: r, reading } = point
    const { target, lead, number } = reading
    const small = r < 10
    c.setLineDash(lead ? [] : small ? [3, 2] : [5, 3])
    c.beginPath()
    c.moveTo(x, y - r)
    c.lineTo(x + r, y)
    c.lineTo(x, y + r)
    c.lineTo(x - r, y)
    c.closePath()
    c.strokeStyle = '#0a1b31'
    c.lineWidth = small ? 3.5 : 6
    c.stroke()
    c.strokeStyle = '#fff'
    c.lineWidth = small ? 2 : 4
    c.stroke()
    c.strokeStyle = target.color
    c.lineWidth = small ? 1 : 2.5
    c.stroke()
    if (small) continue
    c.setLineDash([])
    const text = `B${number} · ${lead ? 'Lead' : 'Near'} ${seconds(point.seconds)}`
    const rx = Math.ceil(c.measureText(text).width / 2) + 6
    const box = placeTarget(layout, point, rx, 9)
    if (!box) continue
    const angle = Math.atan2(box.y - y, box.x - x)
    c.beginPath()
    c.moveTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r)
    c.lineTo(box.x, box.y)
    c.lineWidth = 1.5
    c.stroke()
    c.beginPath()
    c.roundRect(box.x - rx, box.y - 9, rx * 2, 18, 5)
    c.fillStyle = '#0a1b31f2'
    c.fill()
    c.stroke()
    c.fillStyle = '#fff'
    c.fillText(text, box.x, box.y + 0.5)
  }
  c.restore()
}

export function placeTarget(
  layout: LabelLayout,
  anchor: Omit<Anchor, 'reading'>,
  rx: number,
  ry: number,
) {
  const { x, y, radius } = anchor
  const gap = radius + ry + 9
  // Try above the balloon, then either side, before falling back below it.
  const side = rx + radius + 9
  const step = 2 * ry + 5
  for (const dy of [
    -gap,
    -gap - step / 2,
    -gap - step,
    0,
    gap,
    gap + step,
    -gap - 2 * step,
    gap + 2 * step,
    -gap - 3 * step,
    gap + 3 * step,
  ]) {
    for (const dx of dy ? [0, -side, side, -2 * rx, 2 * rx] : [-side, side]) {
      const cx = Math.max(rx + 2, Math.min(layout.width - rx - 2, x + dx))
      const box = { x: cx, y: y + dy, rx, ry }
      if (layout.place(box)) return box
    }
  }
}

export function drawTargetLabels(c: CanvasRenderingContext2D, layout: LabelLayout, targets: Anchor[]) {
  if (!targets.length) return
  c.save()
  c.setLineDash([])
  c.textBaseline = 'middle'
  const font = '"DM Sans Variable", sans-serif'
  for (const anchor of targets) {
    const { target, distance, closestSeconds, speedSeconds } = anchor.reading
    const closest = seconds(closestSeconds)
    const atSpeed = seconds(speedSeconds)
    c.font = '800 12px ' + font
    const valueWidth = Math.max(c.measureText(closest).width, c.measureText(atSpeed).width, 34)
    const rx = Math.ceil((81 + valueWidth) / 2)
    const ry = 28
    const box = placeTarget(layout, anchor, rx, ry)
    if (!box) continue
    const { x, y } = box
    const angle = Math.atan2(y - anchor.y, x - anchor.x)
    c.beginPath()
    c.moveTo(anchor.x + anchor.radius * Math.cos(angle), anchor.y + anchor.radius * Math.sin(angle))
    c.lineTo(x, y)
    c.strokeStyle = '#0a1b31b0'
    c.lineWidth = 3
    c.stroke()
    c.strokeStyle = '#fff'
    c.lineWidth = 1.3
    c.stroke()
    c.beginPath()
    c.roundRect(x - rx, y - ry, 2 * rx, 2 * ry, 7)
    c.fillStyle = '#0a1b31f2'
    c.fill()
    c.strokeStyle = '#ffffff9c'
    c.lineWidth = 1
    c.stroke()
    c.beginPath()
    c.arc(x - rx + 13, y - 15, 4, 0, Math.PI * 2)
    c.fillStyle = target.color
    c.fill()
    c.stroke()
    c.textAlign = 'left'
    c.font = '800 14px ' + font
    c.fillStyle = '#fff'
    c.fillText('B' + anchor.reading.number, x - rx + 23, y - 14.5)
    c.textAlign = 'right'
    c.fillText(meters(distance), x + rx - 9, y - 14.5)
    c.textAlign = 'left'
    c.font = '600 11px ' + font
    c.fillStyle = '#c2d6eb'
    c.fillText('Closest in', x - rx + 9, y + 3)
    c.fillText('At speed', x - rx + 9, y + 17)
    c.textAlign = 'right'
    c.font = '800 12px ' + font
    c.fillStyle = '#7eeeff'
    c.fillText(closest, x + rx - 9, y + 3)
    c.fillStyle = '#fff'
    c.fillText(atSpeed, x + rx - 9, y + 17)
  }
  c.restore()
}
