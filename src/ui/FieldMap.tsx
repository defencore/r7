import { useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { MapPin, Maximize2, Minimize2, Minus, Plus, Scan } from 'lucide-react'
import { Vector4 } from 'three'
import {
  forecast,
  targetReadings,
  type Forecast,
  type ForecastPoint,
  type TargetReading,
} from '../flight/forecast'
import type { Recorder } from '../flight/recorder'
import type { View } from '../scene/camera'
import { ForecastLine, clipSegment, drawMarkers, prediction, drift } from '../scene/forecastLines'
import {
  drawLeadPoints,
  drawTargetLabels,
  LabelLayout,
  leadPoints,
  projectLeads,
} from '../scene/targetLabels'
import { atlas } from '../scene/world'
import './fieldMap.css'

type Point = { x: number; z: number }
type Fit = Point & {
  run: Recorder['run']
  w: number
  h: number
  base: number
  predicted: boolean
}
const launch = '#ea5016'
const vehicle = '#125cc6'

function draw(
  canvas: HTMLCanvasElement,
  rec: Recorder,
  large: boolean,
  zoom: number,
  preview: Forecast,
  readings: readonly TargetReading[],
  showLeadPoints: boolean,
  fit: RefObject<Fit | null>,
) {
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  if (!w || !h) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
  }
  const c = canvas.getContext('2d')!
  c.setTransform(dpr, 0, 0, dpr, 0, 0)
  c.lineJoin = c.lineCap = 'round'
  const {
    run: { frames, config },
    frame,
    index,
  } = rec
  const points = config.control === 'waypoints' ? config.waypoints : []
  const { position, direction, velocity } = frame
  const stride = Math.max(1, Math.floor(frames.length / 800))
  const compact = w < 150
  const margin = Math.min(w * 0.2, h * 0.2, compact ? 13 : large ? 52 : 24)
  // Auto-fit all recorded positions, including the future path while scrubbing.
  let minX = 0,
    maxX = 0,
    minZ = 0,
    maxZ = 0
  function include(p: Point) {
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    minZ = Math.min(minZ, p.z)
    maxZ = Math.max(maxZ, p.z)
  }
  for (let i = 0; i < frames.length; i += stride) include(frames[i].position)
  include(position)
  include(rec.latest.position)
  for (const point of points) include(point)
  const leads = showLeadPoints ? leadPoints(readings, frame.time) : []
  const predicted = preview.rocket.length > 1 || preview.balloons.length > 0 || leads.length > 0
  if (predicted) {
    for (const p of preview.rocket) include(p)
    for (const balloon of preview.balloons) for (const p of balloon.points) include(p)
    for (const lead of leads) {
      include(lead.position)
      include(lead.reading.position)
    }
  }
  const base = Math.min(
    (w - 2 * margin) / Math.max(1, maxX - minX),
    (h - 2 * margin) / Math.max(1, maxZ - minZ),
    w / (large ? 725 : 535),
  )
  let bounds = { run: rec.run, w, h, base, predicted, x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 }
  const last = fit.current
  if (last?.run === rec.run && last.w === w && last.h === h) {
    // Keep the user's zoom relative to the fit they chose. During auto-fit,
    // ignore tiny prediction shifts well within the map's safety margin.
    const manual = zoom !== 1 && (predicted || last.predicted)
    const stable =
      predicted &&
      last.predicted &&
      Math.abs(base / last.base - 1) < 0.02 &&
      Math.hypot(bounds.x - last.x, bounds.z - last.z) * last.base < 3
    if (manual || stable) bounds = last
  }
  fit.current = bounds
  const scale = bounds.base * zoom
  const center = zoom > 1 ? position : bounds
  const x0 = w / 2 - center.x * scale
  const y0 = h / 2 - center.z * scale
  const x = (p: Point) => x0 + p.x * scale
  const y = (p: Point) => y0 + p.z * scale

  const capacity = (large ? 86 : compact ? 35 : 54) / scale
  const exponent = Math.pow(10, Math.floor(Math.log10(capacity)))
  const length = (capacity / exponent >= 5 ? 5 : capacity / exponent >= 2 ? 2 : 1) * exponent
  if (!config.ground) {
    // A distance grid keeps the track readable without implying terrain.
    const spacing = length * scale
    c.fillStyle = '#d8e8f5'
    c.fillRect(0, 0, w, h)
    c.beginPath()
    for (let px = x0 % spacing; px < w; px += spacing) {
      c.moveTo(px, 0)
      c.lineTo(px, h)
    }
    for (let py = y0 % spacing; py < h; py += spacing) {
      c.moveTo(0, py)
      c.lineTo(w, py)
    }
    line('#94aec47a', 1)
  } else {
    // Match the terrain's mirrored edges for flights outside the central tile.
    const image = atlas()
    const tile = image.width * scale
    c.fillStyle = '#d9e7bf'
    c.fillRect(0, 0, w, h)
    // The vehicle, path and targets are relative to launch. Offset only the
    // basemap for the site selected by the user.
    const mapX = x0 - (config.siteEast ?? 0) * scale
    const mapY = y0 + (config.siteNorth ?? 0) * scale
    const left = Math.round(-mapX / tile),
      top = Math.round(-mapY / tile)
    for (let i = left; tile >= 1 && i <= left + 14 && (i - 0.5) * tile + mapX < w; i++) {
      for (let j = top; j <= top + 14 && (j - 0.5) * tile + mapY < h; j++) {
        c.save()
        c.translate(mapX + i * tile, mapY + j * tile)
        c.scale(i % 2 ? -1 : 1, j % 2 ? -1 : 1)
        c.drawImage(image, -tile / 2, -tile / 2, tile, tile)
        c.restore()
      }
    }
  }
  function dot(a: number, b: number, r: number, fill: string) {
    c.beginPath()
    c.arc(a, b, r, 0, Math.PI * 2)
    c.fillStyle = fill
    c.fill()
    c.strokeStyle = 'white'
    c.lineWidth = 1.5
    c.stroke()
  }
  function line(color: string, width: number) {
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke()
  }
  function path(from: number, to: number, future: boolean) {
    if (from >= to) return
    c.beginPath()
    for (let i = from; i < to; i += stride) {
      const p = frames[i].position
      c.lineTo(x(p), y(p))
    }
    const end = frames[to].position
    c.lineTo(x(end), y(end))
    if (future) c.setLineDash([4, 5])
    line('#ffffffe6', 4)
    line(future ? '#64748b' : launch, 2.2)
    c.setLineDash([])
  }
  const mode = large ? 'large' : 'small'
  const start = new Vector4()
  const end = new Vector4()
  function projected(track: readonly ForecastPoint[], color: string) {
    if (track.length < 2) return []
    const trace = new ForecastLine(mode)
    let px = x(track[0]),
      py = y(track[0])
    for (let i = 1; i < track.length; i++) {
      const tx = x(track[i]),
        ty = y(track[i])
      const seconds = track[i].secondsAhead
      if (seconds && tx >= 0 && tx <= w && ty >= 0 && ty <= h)
        trace.markers.push({ x: tx, y: ty, seconds, position: track[i] })
      if (!seconds && i < track.length - 1 && (tx - px) ** 2 + (ty - py) ** 2 < 0.5) continue
      // A fast balloon can travel far beyond a zoomed map. Generate arrowheads
      // only for the visible portion, regardless of the distance travelled.
      if (color === drift && zoom !== 1) {
        start.set((2 * px) / w - 1, 1 - (2 * py) / h, 0, 1)
        end.set((2 * tx) / w - 1, 1 - (2 * ty) / h, 0, 1)
        clipSegment(start, end, w, h, trace)
      } else trace.segment(px, py, tx, ty)
      px = tx
      py = ty
    }
    trace.draw(c, color)
    return trace.markers
  }
  path(index, frames.length - 1, true)
  path(0, index, false)
  const balloons = preview.balloons.map((balloon) => projected(balloon.points, drift))
  const rocket = projected(preview.rocket, prediction)
  const layout = new LabelLayout(w, h)
  const diamonds = projectLeads(layout, leads, (p) => ({ x: x(p), y: y(p), visible: true }), !large)
  const radius = large ? 16 : compact ? 9 : 12
  layout.occupied.push({ x: x(position), y: y(position), rx: radius, ry: radius })
  const anchors = readings.flatMap((reading) => {
    const px = x(reading.position)
    const py = y(reading.position)
    const r = large ? 5 : 3
    if (px < -r || px > w + r || py < -r || py > h + r) return []
    layout.occupied.push({ x: px, y: py, rx: r, ry: r })
    return [{ x: px, y: py, radius: r, reading }]
  })
  drawMarkers(c, mode, layout, rocket, balloons)
  for (const a of anchors) dot(a.x, a.y, a.radius, a.reading.target.color)
  if (large) drawTargetLabels(c, layout, anchors)
  drawLeadPoints(c, layout, diamonds)
  dot(x0, y0, large ? 6 : 4.5, launch)
  if (large && Math.hypot(x(position) - x0, y(position) - y0) > 35) {
    c.font = '700 11px "DM Sans Variable",sans-serif'
    c.textAlign = 'center'
    c.strokeStyle = '#fffffff0'
    c.lineWidth = 3
    c.strokeText('Launch', x0, y0 + 19)
    c.fillStyle = '#783414'
    c.fillText('Launch', x0, y0 + 19)
  }
  c.font = 'bold ' + (large ? 12 : 10) + 'px sans-serif'
  c.textAlign = 'center'
  const labels: [number, number][] = []
  points.forEach((pt, i) => {
    const px = x(pt),
      py = y(pt)
    const cy = py > 28 ? py - (large ? 24 : 19) : py + 19
    const gap = large ? 21 : 17
    let cx = px
    // Offset coincident labels, keeping each tethered to the exact position.
    for (let k = 0; k < 12 && labels.some(([u, v]) => Math.hypot(cx - u, cy - v) < gap); k++) {
      cx = px + (k % 2 === 0 ? 1 : -1) * Math.ceil((k + 1) / 2) * gap
    }
    labels.push([cx, cy])
    c.beginPath()
    c.moveTo(px, py)
    c.lineTo(cx, cy)
    line('#523a9e', 1.5)
    dot(cx, cy, large ? 9 : 7, frame.waypoint > i ? '#1a8c68' : '#6040b5')
    c.fillStyle = '#fff'
    c.fillText(String(i + 1), cx, cy + 3.7)
  })

  // Fall back to the ground track for a vertical vehicle under a canopy.
  const axis = Math.hypot(direction.x, direction.z) > 0.001 ? direction : velocity
  const bearing =
    Math.hypot(axis.x, axis.z) > 0.001 ? Math.atan2(axis.x, -axis.z) : (config.azimuth * Math.PI) / 180
  c.save()
  c.translate(x(position), y(position))
  c.rotate(bearing)
  c.scale(radius, radius)
  c.beginPath()
  c.moveTo(0, -1)
  c.lineTo(0.63, 0.74)
  c.lineTo(0, 0.44)
  c.lineTo(-0.63, 0.74)
  c.closePath()
  c.fillStyle = vehicle
  c.shadowColor = '#172c5077'
  c.shadowBlur = 4
  c.fill()
  line('white', 1.75 / radius)
  c.restore()

  const caption = length >= 1000 ? length / 1000 + ' km' : length + ' m'
  c.font = '700 ' + (large ? 12 : 10) + 'px "DM Sans Variable",sans-serif'
  c.textAlign = 'left'
  c.fillStyle = '#ffffffda'
  c.beginPath()
  c.roundRect(5, h - 26, Math.max(length * scale, c.measureText(caption).width) + 10, 21, 4)
  c.fill()
  c.fillStyle = '#203047'
  c.fillText(caption, 10, h - 14)
  c.beginPath()
  c.moveTo(10, h - 12)
  c.lineTo(10, h - 9)
  c.lineTo(10 + length * scale, h - 9)
  c.lineTo(10 + length * scale, h - 12)
  line('#203047', 1.5)
}

export function FieldMap({ rec, view, pick }: { rec: Recorder; view: View; pick?: () => void }) {
  const [large, setLarge] = useState(false)
  const [zoom, setZoom] = useState(1)
  const ref = useRef<HTMLCanvasElement>(null)
  const fit = useRef<Fit | null>(null)
  const { run, frame } = rec
  const preview = forecast(rec, view)
  const readings = targetReadings(rec)
  const redraw = useEffectEvent(() =>
    draw(ref.current!, rec, large, zoom, preview, readings, view.showLeadPoints, fit),
  )
  const firstBalloon = readings[0]?.target
  useLayoutEffect(() => {
    const observer = new ResizeObserver(redraw)
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    redraw()
  }, [rec, run, frame, large, zoom, preview, readings, view.showLeadPoints])
  const toggle = () => {
    setLarge(!large)
    setZoom(1)
  }
  return (
    <div className={'fieldMap' + (large ? ' mapOpen' : '')}>
      <button
        className="mapFace"
        aria-label={large ? 'Collapse field map' : 'Expand field map'}
        aria-expanded={large}
        onClick={toggle}
      >
        <canvas ref={ref} />
        <span className="mapNorth">
          <i />N
        </span>
        <span className="mapCorner">{large ? <Minimize2 /> : <Maximize2 />}</span>
      </button>
      {large && (
        <>
          {pick && (
            <button
              className="mapPick"
              onClick={() => {
                toggle()
                pick()
              }}
            >
              <MapPin />
              Set launch point
            </button>
          )}
          <div className="mapZoom">
            <button
              aria-label="Zoom in on map"
              onClick={() => setZoom(Math.min(8, zoom * 2))}
              disabled={zoom >= 8}
            >
              <Plus />
            </button>
            <button aria-label="Fit map to flight" title="Fit flight" onClick={() => setZoom(1)}>
              <Scan />
            </button>
            <button
              aria-label="Zoom out on map"
              onClick={() => setZoom(Math.max(0.25, zoom / 2))}
              disabled={zoom <= 0.25}
            >
              <Minus />
            </button>
          </div>
          <div className="mapLegend">
            <span>
              <i style={{ background: vehicle }} />
              Rocket
            </span>
            <span>
              <i style={{ background: launch }} />
              Launch
            </span>
            {run.config.control === 'waypoints' && (
              <span>
                <i style={{ background: '#6040b5' }} />
                Waypoint
              </span>
            )}
            {firstBalloon && (
              <span>
                <i style={{ background: firstBalloon.color }} />
                Balloon
              </span>
            )}
            {preview.rocket.length > 1 && (
              <span className="pathKey">
                <i style={{ color: prediction }} />
                Prediction
              </span>
            )}
            {preview.balloons.length > 0 && (
              <span className="pathKey">
                <i style={{ color: drift }} />
                Balloon path
              </span>
            )}
          </div>
        </>
      )}
    </div>
  )
}
