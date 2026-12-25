import type { Config, Frame } from '../types.ts'
import { airframe } from '../physics/airframe.ts'
import { noseLength, noseProfile } from '../physics/outline.ts'
import { routedFraction } from '../physics/routing.ts'
import { sampleTime } from '../physics/clock.ts'
import { bodyAxes, dot, sub } from '../physics/vector.ts'
import { windVector } from '../physics/wind.ts'
import { height, width } from './flowDemo.ts'

type Point = [number, number]

// In the side view +x points aft, +y down in the body frame. Rotate
// the outline so the projected incoming air travels left to right.
export function flowAngle(config: Config, frame: Frame, version: number) {
  if (frame.onGuide || frame.onPad) return null
  const { pitchAxis } = bodyAxes(frame.direction, config.azimuth, frame.bank, frame.referenceRight)
  const wind = windVector(config, frame.position, sampleTime(frame), version)
  const air = sub(frame.velocity, wind)
  const forward = dot(air, frame.direction)
  const down = dot(air, pitchAxis)
  return Math.hypot(forward, down) < 1e-6 ? null : Math.atan2(down, forward)
}

// Scan convert each polygon separately so overlapping blades stay solid.
// Use a half-open edge rule at vertices, including concave imported outlines.
function fill(mask: Uint8Array, points: Point[]) {
  for (let y = 0; y < height; y++) {
    const row = y + 0.5
    const cuts: number[] = []
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [x0, y0] = points[j]
      const [x1, y1] = points[i]
      if (y0 > row !== y1 > row) cuts.push(x0 + ((row - y0) * (x1 - x0)) / (y1 - y0))
    }
    cuts.sort((a, b) => a - b)
    for (let i = 1; i < cuts.length; i += 2) {
      const left = Math.ceil(cuts[i - 1] - 0.5)
      const right = Math.ceil(cuts[i] - 0.5)
      mask.fill(1, y * width + left, y * width + right)
    }
  }
}

export function flowProfile(config: Config, frame: Frame, angle: number) {
  const { rocket } = config
  const { length } = rocket
  const radius = rocket.diameter / 2
  const nose = noseLength(rocket)
  const outline: Point[] = noseProfile(rocket).map(([r, distance]) => [nose - distance, r])
  if (!outline.length) outline.push([0, radius])
  const shell: Point[] = [
    [length, radius],
    ...outline,
    ...outline.map(([x, y]): Point => [x, -y]).reverse(),
    [length, -radius],
  ]
  const polygons = [shell]
  const geometry = airframe(config)
  for (const blade of geometry.blades) {
    const { fin, key, pivot, cos, sin } = blade
    if (frame.finFlow?.[key]?.detached) continue
    const travel = geometry.selected(fin) ? routedFraction(config, blade, frame, frame.finReference) : 0
    const turn =
      ((travel * config.finLimit * Math.PI) / 180) * (frame.finReference === undefined ? -1 : 1)
    const chord = Math.cos(turn)
    const normal = Math.sin(turn) * sin
    polygons.push(
      fin.points.map(([aft, span]) => [
        fin.offset + pivot + (aft - pivot) * chord,
        (0.975 * radius + span) * cos + (aft - pivot) * normal,
      ]),
    )
  }

  const c = Math.cos(angle),
    s = Math.sin(angle)
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (const polygon of polygons) {
    for (const point of polygon) {
      const [aft, down] = point
      point[0] = aft * c - down * s
      point[1] = aft * s + down * c
      left = Math.min(left, point[0])
      right = Math.max(right, point[0])
      top = Math.min(top, point[1])
      bottom = Math.max(bottom, point[1])
    }
  }
  // A uniform fit leaves an open inlet, a long wake and space above/below
  // the model even for a broadside snapshot or fins overhanging the tail.
  const scale = Math.min((width * 0.58) / (right - left), (height * 0.42) / (bottom - top))
  const x0 = width * 0.4 - ((left + right) * scale) / 2
  const y0 = height / 2 - ((top + bottom) * scale) / 2
  const mask = new Uint8Array(width * height)
  for (const polygon of polygons) {
    fill(
      mask,
      polygon.map(([x, y]) => [x0 + x * scale, y0 + y * scale]),
    )
  }
  // Keep the centerline connected when a very slender body is subpixel.
  if (radius * scale < 1) {
    const steps = Math.ceil(length * scale * 2)
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * length * scale
      mask[Math.floor(y0 + t * s) * width + Math.floor(x0 + t * c)] = 1
    }
  }
  return mask
}
