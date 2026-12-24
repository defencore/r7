import type { Recorder } from '../flight/recorder'
import type { Forecast, TargetReading } from '../flight/forecast'
import { balloonHeight } from '../flight/models.ts'
import { drawForecast } from './forecastLines.ts'
import {
  drawLeadPoints,
  drawTargetLabels,
  type LabelLayout,
  projectLeads,
  type LeadPoint,
} from './targetLabels.ts'
import { CameraRig, mounted, vec, type View } from './camera.ts'

type Context = CanvasRenderingContext2D

function ellipse(c: Context, x: number, y: number, rx: number, ry: number, strength: number) {
  c.save()
  c.translate(x, y)
  c.scale(rx, ry)
  const shade = c.createRadialGradient(0, 0, 0, 0, 0, 1)
  shade.addColorStop(0, 'rgba(21,42,24,' + strength + ')')
  shade.addColorStop(0.6, 'rgba(21,42,24,' + strength * 0.68 + ')')
  shade.addColorStop(1, 'rgba(21,42,24,0)')
  c.fillStyle = shade
  c.fillRect(-1, -1, 2, 2)
  c.restore()
}

function guide(c: Context, rig: CameraRig, rec: Recorder) {
  const direction = vec(rec.frame.direction)
  const nose = vec(rec.frame.position).addScaledVector(direction, rec.run.config.rocket.length * 1.03)
  const start = rig.project(nose)
  if (!start.visible || start.x < 0 || start.x > rig.width || start.y < 0 || start.y > rig.height) return
  // Measure forward from the nose at every zoom. Even looking directly
  // down the launch axis, keep the entire segment ahead of the near plane.
  const depth = -nose.clone().applyMatrix4(rig.camera.matrixWorldInverse).z
  const length = Math.min(0.35 * rig.span, (depth - rig.camera.near) / 2)
  const end = rig.project(nose.addScaledVector(direction, length))
  if (!end.visible || Math.hypot(end.x - start.x, end.y - start.y) < 1) return
  const fade = c.createLinearGradient(start.x, start.y, end.x, end.y)
  fade.addColorStop(0, '#ffffffed')
  fade.addColorStop(1, '#ffffff00')
  c.lineWidth = 2
  c.strokeStyle = fade
  c.setLineDash([6, 7])
  c.beginPath()
  c.moveTo(start.x, start.y)
  c.lineTo(end.x, end.y)
  c.stroke()
  c.setLineDash([])
}

function path(
  c: Context,
  rig: CameraRig,
  rec: Recorder,
  view: View,
  paths: Forecast,
  layout: LabelLayout,
) {
  const {
    frame,
    run: { config, frames },
  } = rec
  if (view.showGuide && !rec.started && !mounted(view.camera)) guide(c, rig, rec)
  if (rec.started && view.showTrail && !mounted(view.camera)) {
    const draw = (from: number, to: number) => {
      c.beginPath()
      const stride = Math.max(1, Math.floor((to - from) / 1200))
      let connected = false
      for (let i = from; ; i = Math.min(i + stride, to)) {
        const p = rig.project(frames[i].position)
        if (p.visible) {
          if (connected) c.lineTo(p.x, p.y)
          else c.moveTo(p.x, p.y)
        }
        connected = p.visible
        if (i === to) break
      }
    }
    c.save()
    if (rec.reviewing) {
      draw(rec.index, frames.length - 1)
      c.lineWidth = 2
      c.strokeStyle = '#ffffffbd'
      c.setLineDash([5, 6])
      c.stroke()
      c.setLineDash([])
    }
    draw(0, rec.index)
    c.lineWidth = 4.5
    c.strokeStyle = '#ffffffab'
    c.stroke()
    c.lineWidth = 2.25
    c.strokeStyle = '#fb601f'
    c.stroke()
    c.restore()
  }
  if (paths.rocket.length || paths.balloons.length) {
    c.save()
    // The flight trace originates at the tail. Leave the visible body clear
    // of the overlay, including when Follow enlarges the distant vehicle.
    const tail = rig.project(frame.position)
    const nose = rig.project(
      vec(frame.position).addScaledVector(vec(frame.direction), config.rocket.length * rig.scale),
    )
    if (tail.visible && nose.visible && view.camera !== 'Nose') {
      const dx = nose.x - tail.x,
        dy = nose.y - tail.y
      const length = Math.hypot(dx, dy)
      const radius = Math.max(3, ((length * config.rocket.diameter) / config.rocket.length) * 0.58)
      // Keep distance text clear of the cutout around the visible rocket.
      layout.occupied.push({
        x: (tail.x + nose.x) / 2,
        y: (tail.y + nose.y) / 2,
        rx: Math.abs(dx) / 2 + radius,
        ry: Math.abs(dy) / 2 + radius,
      })
      c.beginPath()
      c.rect(0, 0, rig.width, rig.height)
      c.save()
      c.translate(tail.x, tail.y)
      c.rotate(Math.atan2(dy, dx))
      c.roundRect(-radius, -radius, length + 2 * radius, 2 * radius, radius)
      c.restore()
      c.clip('evenodd')
    }
    drawForecast(c, rig, paths, layout)
    c.restore()
  }
  // A short plume made of expanding, advected particles. Spawn times come
  // from the recorded clock to keep particle positions identical on replay.
  if (!mounted(view.camera) && frame.time < config.motor.curve.at(-1)![0] + 1.8) {
    for (let i = Math.max(0, rec.index - 165); i < rec.index; i++) {
      const sample = frames[i]
      if (sample.thrust <= 0) continue
      const age = frame.time - sample.time
      const a = (config.windAzimuth * Math.PI) / 180
      const v = vec(sample.position)
      v.x += age * (Math.sin(a) * config.windSpeed * 0.36 + Math.sin(i * 31) * 0.18)
      v.z -= age * Math.cos(a) * config.windSpeed * 0.36
      v.y += age * (0.25 + 0.2 * Math.cos(i * 43))
      const pt = rig.project(v)
      if (!pt.visible) continue
      const radius =
        ((config.rocket.diameter + age * (0.25 + 0.09 * Math.sin(i * 37))) * rig.height) / rig.span
      const puff = c.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, radius)
      puff.addColorStop(0, 'rgba(255,254,246,' + 0.55 * (1 - age / 1.7) + ')')
      puff.addColorStop(1, '#f4f3f600')
      c.fillStyle = puff
      c.fillRect(pt.x - radius, pt.y - radius, radius * 2, radius * 2)
    }
  }
  if (config.control === 'waypoints') {
    config.waypoints.forEach((wp, i) => {
      const p = rig.project(wp)
      if (!p.visible) return
      c.fillStyle = i < frame.waypoint ? '#008259' : '#352793'
      c.strokeStyle = 'white'
      c.lineWidth = 2
      c.beginPath()
      c.arc(p.x, p.y, 10, 0, Math.PI * 2)
      c.fill()
      c.stroke()
      c.fillStyle = 'white'
      c.textAlign = 'center'
      c.font = 'bold 12px sans-serif'
      c.fillText(String(i + 1), p.x, p.y + 4)
    })
  }
}

// Draw symbols over the true perspective terrain. Using the same camera
// matrix avoids screen-space drift when banking or switching viewpoints.
export function drawWorldOverlay(
  c: Context,
  rig: CameraRig,
  rec: Recorder,
  view: View,
  paths: Forecast,
  readings: readonly TargetReading[],
  leads: LeadPoint[],
  layout: LabelLayout,
) {
  const { frame } = rec
  c.clearRect(0, 0, rig.width, rig.height)
  c.save()
  if (rec.run.config.ground && !mounted(view.camera) && frame.position.y > 1) {
    const p = rig.project(frame.position)
    const g = rig.project({ ...frame.position, y: 0 })
    if (g.visible && p.visible) {
      c.beginPath()
      c.strokeStyle = '#344661a3'
      c.lineWidth = 1.4
      c.setLineDash([4, 5])
      c.moveTo(p.x, p.y)
      c.lineTo(g.x, g.y)
      c.stroke()
      c.setLineDash([])
      ellipse(c, g.x, g.y, 13, 5, 0.55)
    }
  }
  const diamonds = projectLeads(layout, leads, (p) => rig.project(p))
  const anchors = readings.flatMap((reading) => {
    const { x, y, visible } = rig.project(reading.position)
    if (!visible || x < 0 || x > rig.width || y < 0 || y > rig.height) return []
    // Project a camera-facing radius so the label clears the envelope even
    // when looking down or rolling with the rocket.
    const up = vec({ x: 0, y: balloonHeight / 2, z: 0 }).applyQuaternion(rig.camera.quaternion)
    const radius = Math.max(4, y - rig.project(up.add(reading.position)).y)
    layout.occupied.push({ x, y, rx: radius, ry: radius })
    return [{ x, y, radius, reading }]
  })
  path(c, rig, rec, view, paths, layout)
  drawTargetLabels(c, layout, anchors)
  drawLeadPoints(c, layout, diamonds)
  c.restore()
}
