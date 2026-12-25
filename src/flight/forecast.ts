import { ended } from '../physics/clock.ts'
import type { Frame, Input, Vec } from '../types.ts'
import type { View } from '../scene/camera.ts'
import { DT, step } from '../physics/index.ts'
import { add, dot, norm, scale, sub } from '../physics/vector.ts'
import { targetPosition, type Target } from './models.ts'
import { emptyInput, type Recorder, type Recording } from './recorder.ts'

export type ForecastPoint = Vec & { secondsAhead?: number }
export type Forecast = {
  rocket: readonly ForecastPoint[]
  balloons: readonly { id: string; points: readonly ForecastPoint[] }[]
}
export type TargetReading = {
  target: Target
  number: number
  position: Vec
  distance: number
  closestSeconds: number | null
  speedSeconds: number | null
  lead: { position: Vec; seconds: number } | null
}
type Options = Pick<View, 'showPrediction' | 'showTargetPaths'>
const none: Forecast = { rocket: [], balloons: [] }
const balloonSeconds = 15
const markerCount = 3
const horizon = 600

// Recorded changes apply to the interval *after* their index. The first
// unplayed change must never influence a prediction at the replay cursor.
function previousInput(rec: Recorder) {
  const changes = rec.run.inputs
  if (!rec.reviewing) return changes.at(-1)
  let lo = 0,
    hi = changes.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (changes[mid].index < rec.index) lo = mid + 1
    else hi = mid
  }
  return changes[lo - 1]
}

function sameCommand(a: Input, b: Input) {
  return (
    a.pitch === b.pitch &&
    a.yaw === b.yaw &&
    a.roll === b.roll &&
    a.power === b.power &&
    a.aim === b.aim &&
    a.legacyAxes === b.legacyAxes &&
    a.main === b.main &&
    a.drogue === b.drogue
  )
}

type Sample = { time: number; position: Vec }
type Approach = { time: number; squared: number }

// In the moving balloon's coordinate system the closest point on a forecast
// segment is the projection of the origin onto the segment, clamped to its ends.
function closest(a: Vec, b: Vec, start: number, end: number, later?: Approach): Approach {
  const delta = sub(b, a)
  const length2 = dot(delta, delta)
  const t = length2 ? Math.max(0, Math.min(1, -dot(a, delta) / length2)) : 0
  const point = add(a, scale(delta, t))
  const squared = dot(point, point)
  return later && later.squared < squared ? later : { time: start + (end - start) * t, squared }
}

// Only retain display samples and one simulation frame. Calling step directly
// keeps forecasts independent of the flight log, peaks and balloon contacts.
class Projection {
  readonly start: number
  readonly origin: Frame
  readonly input: Input
  private end: Frame
  private samples: Sample[] = []
  // Cumulative path length through the sample where the first chute opens.
  private travel: number[] = []
  private approaches = new WeakMap<Target, Approach[]>()
  private cursor?: Frame
  private visible: ForecastPoint[] = []

  constructor(rec: Recorder, input: Input) {
    this.start = rec.index
    this.origin = this.end = rec.frame
    this.input = { ...input }
  }

  matches(rec: Recorder, input: Input, prior: Recording['inputs'][number] | undefined) {
    if (
      rec.index < this.start ||
      rec.run.frames[this.start] !== this.origin ||
      rec.frame.time > this.end.time ||
      // The old path length ends at deployment. After a tear the new
      // forecast must start at the current free-flight sample.
      rec.frame.mainTorn !== this.origin.mainTorn ||
      rec.frame.drogueTorn !== this.origin.drogueTorn ||
      !sameCommand(this.input, input)
    )
      return false
    // Even if the stick is back at neutral, a maneuver between two renders
    // can have changed the state from which this prediction must start.
    return (
      !prior ||
      prior.index < this.start ||
      (prior.index === this.start && sameCommand(this.input, prior))
    )
  }

  extend(run: Recording, seconds: number) {
    if (ended(this.end) || this.end.time >= horizon) return false
    const input = { ...this.input }
    if (this.end !== this.origin) input.main = input.drogue = false
    for (let i = 0; i < seconds / DT; i++) {
      const underCanopy = this.end.main || this.end.drogue
      const frame = step(run.config, this.end, input, run.physicsVersion)
      // Deployment buttons are one-shot commands, unlike held steering.
      input.main = input.drogue = false
      this.end = frame
      const done = ended(frame) || frame.time >= horizon
      const stride = frame.main || frame.drogue ? 25 : 5
      if (done || i % stride === 0 || frame.events.length || i === seconds / DT - 1) {
        // The travel prefix ends at the first deployment, even if the canopy tears.
        if (!underCanopy && this.travel.length === this.samples.length) {
          const previous = this.samples.at(-1) ?? this.origin
          this.travel.push((this.travel.at(-1) ?? 0) + norm(sub(frame.position, previous.position)))
        }
        this.samples.push({ time: frame.time, position: frame.position })
      }
      if (done) break
    }
    this.cursor = undefined
    return true
  }

  private firstAfter(time: number) {
    let lo = 0,
      hi = this.samples.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.samples[mid].time <= time) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  // Interpolate the first time the predicted path length reaches the direct
  // distance to the moving balloon, independently of the current heading.
  lead(frame: Frame, target: Target, distance: number) {
    const first = this.firstAfter(frame.time)
    if (first >= this.travel.length || !distance) return null
    const start = this.travel[first] - norm(sub(this.samples[first].position, frame.position))
    let previous = frame.time
    let gap = distance
    for (let i = first; i < this.travel.length; i++) {
      const { time } = this.samples[i]
      const range = norm(sub(targetPosition(target, time), frame.position))
      const remaining = range - (this.travel[i] - start)
      if (remaining <= 0) {
        const at = previous + ((time - previous) * gap) / (gap - remaining)
        return { position: targetPosition(target, at), seconds: at - frame.time }
      }
      previous = time
      gap = remaining
    }
    return null
  }

  closestSeconds(frame: Frame, target: Target, offset: Vec) {
    const samples = this.samples
    const index = this.firstAfter(frame.time)
    const next = samples[index]
    if (!next) return null

    // best[i] covers all segments from sample i onwards. Only evaluate new
    // segments on extension, then carry any improvement back to earlier starts.
    const relative = (p: Sample) => sub(p.position, targetPosition(target, p.time))
    let best = this.approaches.get(target)
    if (!best) {
      best = []
      this.approaches.set(target, best)
    }
    const old = best.length
    if (old < samples.length - 1) {
      let b = relative(samples[samples.length - 1])
      for (let i = samples.length - 2; i >= old; i--) {
        const a = relative(samples[i])
        best[i] = closest(a, b, samples[i].time, samples[i + 1].time, best[i + 1])
        b = a
      }
      for (let i = old - 1; i >= 0 && best[old].squared < best[i].squared; i--) best[i] = best[old]
    }
    // The cursor can be between samples, so use the actual frame for the first segment.
    return closest(offset, relative(next), frame.time, next.time, best[index]).time - frame.time
  }

  from(frame: Frame) {
    if (frame !== this.cursor) {
      this.cursor = frame
      this.visible = [frame.position]
      // The stored path has irregular sample intervals. Split its segments at
      // whole seconds relative to the current cursor, without resimulating.
      let previous: Sample = frame
      let secondsAhead = 1
      for (let i = this.firstAfter(frame.time); i < this.samples.length; i++) {
        const sample = this.samples[i]
        let point: ForecastPoint = sample.position
        const time = frame.time + secondsAhead
        if (secondsAhead <= markerCount && sample.time >= time - 1e-9) {
          if (Math.abs(sample.time - time) < 1e-9) {
            point = { ...point, secondsAhead }
          } else {
            const t = (time - previous.time) / (sample.time - previous.time)
            const position = add(previous.position, scale(sub(point, previous.position), t))
            this.visible.push({ ...position, secondsAhead })
          }
          secondsAhead++
        }
        this.visible.push(point)
        previous = sample
      }
    }
    return this.visible
  }
}

type Cache = {
  projection?: Projection
  balloonFrame?: Frame
  targets?: Recording['targets']
  balloons?: Forecast['balloons']
  readings?: { frame: Frame; targets: Target[]; values: TargetReading[] }
  shown: Forecast
}
const forecasts = new WeakMap<Recording, Cache>()

function cacheFor(run: Recording) {
  let cache = forecasts.get(run)
  if (!cache) {
    cache = { shown: none }
    forecasts.set(run, cache)
  }
  return cache
}

function predictRocket(rec: Recorder, cache: Cache) {
  if (ended(rec.frame) || rec.frame.time >= horizon) return
  const prior = previousInput(rec)
  const command = rec.reviewing
    ? { ...(prior ?? emptyInput()), aim: rec.frame.aim, main: false, drogue: false }
    : rec.input
  if (!cache.projection?.matches(rec, command, prior)) {
    cache.projection = new Projection(rec, command)
    cache.projection.extend(rec.run, 30)
    cache.readings = undefined
  }
  return cache.projection
}

// Extend long flights a few simulated seconds per animation frame. Orbiting,
// zooming and redrawing the map reuse the same world-space path.
export function extendForecast(rec: Recorder) {
  const cache = forecasts.get(rec.run)
  if (ended(rec.frame) || !cache?.projection?.extend(rec.run, 10)) return false
  cache.readings = undefined
  return true
}

export function targetReadings(rec: Recorder): readonly TargetReading[] {
  const { frame, run } = rec
  const cache = cacheFor(run)
  const active = (target: Target) => (run.contacts.get(target.id)?.index ?? Infinity) > rec.index
  const projection = run.targets.some(active) ? predictRocket(rec, cache) : undefined
  if (cache.readings?.frame === frame && cache.readings.targets === run.targets)
    return cache.readings.values

  const values: TargetReading[] = []
  for (const [index, target] of run.targets.entries()) {
    if (!active(target)) continue
    const position = targetPosition(target, frame.time)
    const offset = sub(frame.position, position)
    const distance = norm(offset)
    values.push({
      target,
      number: index + 1,
      position,
      distance,
      closestSeconds: projection?.closestSeconds(frame, target, offset) ?? null,
      speedSeconds: !ended(frame) && frame.speed > 0 ? distance / frame.speed : null,
      lead: projection?.lead(frame, target, distance) ?? null,
    })
  }
  cache.readings = { frame, targets: run.targets, values }
  return values
}

function predictBalloons(rec: Recorder, cache: Cache) {
  const { frame, run } = rec
  if (cache.balloonFrame === frame && cache.targets === run.targets && cache.balloons)
    return cache.balloons
  cache.balloonFrame = frame
  cache.targets = run.targets
  cache.balloons = run.targets.flatMap((target) => {
    if (
      (target.motion === 'steady' && !target.speed) ||
      (run.contacts.get(target.id)?.index ?? Infinity) <= rec.index
    )
      return []
    const steps = target.motion === 'random' ? 60 : 15
    const points = Array.from({ length: steps + 1 }, (_, i) => {
      const secondsAhead = (i * balloonSeconds) / steps
      const point = targetPosition(target, frame.time + secondsAhead)
      return secondsAhead > 0 && secondsAhead <= markerCount && Number.isInteger(secondsAhead)
        ? { ...point, secondsAhead }
        : point
    })
    return [{ id: target.id, points }]
  })
  return cache.balloons
}

export function forecast(rec: Recorder, view: Options): Forecast {
  if (!view.showPrediction && !view.showTargetPaths) return none
  const cache = cacheFor(rec.run)
  const rocket = view.showPrediction
    ? (predictRocket(rec, cache)?.from(rec.frame) ?? none.rocket)
    : none.rocket
  const balloons = view.showTargetPaths ? predictBalloons(rec, cache) : none.balloons
  if (cache.shown.rocket !== rocket || cache.shown.balloons !== balloons)
    cache.shown = { rocket, balloons }
  return cache.shown
}
