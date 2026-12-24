import { pitchOffset, type Orientation } from './orientation.ts'
import type { CameraRig } from './camera'

// Rotate the scale with the world, but leave its numbers upright. Draw it
// below the balloon diamonds so the middle of the view stays usable.
export function drawFirstPersonScale(
  c: CanvasRenderingContext2D,
  { width, height, camera }: CameraRig,
  { elevation, upAngle }: Orientation,
) {
  const roll = (upAngle * Math.PI) / 180
  const compact = width < 215
  const gap = Math.min(20, width * 0.09)
  const arm = Math.min(47, width * 0.18)
  const step = compact ? 20 : 10
  const gold = '#ffdb76'
  c.save()
  c.translate(width / 2, height / 2)
  c.rotate(roll)
  c.lineJoin = 'round'
  c.lineCap = 'round'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const fontSize = compact ? 9 : width > 365 ? 13 : 11
  c.font = '800 ' + fontSize + 'px "DM Sans Variable", sans-serif'
  const ink = '#071b35ce'
  function stroke(color: string, weight: number) {
    c.strokeStyle = ink
    c.lineWidth = weight + 2
    c.stroke()
    c.strokeStyle = color
    c.lineWidth = weight
    c.stroke()
  }
  function label(mark: number, x: number, y: number, color: string) {
    c.save()
    c.translate(x, y)
    c.rotate(-roll)
    c.strokeStyle = ink
    c.lineWidth = 3
    c.fillStyle = color
    c.strokeText(mark + '°', 0, 0)
    c.fillText(mark + '°', 0, 0)
    c.restore()
  }
  const fov = camera.getEffectiveFOV()
  const base = Math.round(elevation / step) * step
  const horizon = pitchOffset(elevation, 0, height, fov)
  // Reserve the strips of telemetry above and below the picture. The
  // indicator can move further out to either side as the vehicle banks.
  const margin = compact ? 25 : 35
  const edge = Math.max(6, height / 2 - margin) / Math.max(0.01, Math.abs(Math.cos(roll)))
  const limit = Math.min(width / 2 - 15, edge)
  for (let mark = base - 3 * step; mark <= base + 3 * step; mark += step) {
    if (mark === 0 || Math.abs(mark) > 90) continue
    const y = pitchOffset(elevation, mark, height, fov)
    if (y === null || Math.abs(y) > Math.min(limit - 8, height * 0.31)) continue
    c.setLineDash(mark < 0 ? [3, 3] : [])
    c.beginPath()
    for (const side of [-1, 1]) {
      c.moveTo(side * gap, y)
      c.lineTo(side * arm, y)
      c.lineTo(side * arm, y + Math.sign(mark) * 3)
    }
    stroke('#fff', 1.3)
    if (width >= 140) label(mark, arm + 15, y, '#fff')
  }
  c.setLineDash([])
  if (horizon !== null) {
    // At high bank the horizon can still cross a corner of the window
    // even when the middle of the line has gone off screen.
    if (Math.abs(horizon) < Math.hypot(width, height) / 2) {
      c.beginPath()
      for (const side of [-1, 1]) {
        c.moveTo(side * gap, horizon)
        c.lineTo(side * width, horizon)
      }
      stroke(gold, 2)
    }
    if (Math.abs(horizon) <= limit) {
      label(0, -arm - 12, horizon - 8, gold)
    } else {
      // The actual horizon is off the scale. Point towards it without
      // drawing a false level line through the sky or the terrain.
      const sign = Math.sign(horizon)
      const y = sign * limit
      c.beginPath()
      c.moveTo(-7, y)
      c.lineTo(0, y + sign * 4)
      c.lineTo(7, y)
      stroke(gold, 2)
      if (width >= 140) label(0, -20, y, gold)
    }
  }
  c.restore()
}
