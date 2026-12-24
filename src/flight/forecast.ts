import type { Frame, Input, Vec } from '../types.ts'
import type { View } from '../scene/camera.ts'
import { DT, step } from '../physics/index.ts'
import { targetPosition } from './models.ts'
import { emptyInput, type Recorder, type Recording } from './recorder.ts'

export type Forecast = {
  rocket: readonly Vec[]
  balloons: readonly { id: string; points: readonly Vec[] }[]
}
type Options = Pick<View, 'showPrediction' | 'showTargetPaths'>
const none: Forecast = { rocket: [], balloons: [] }
const balloonSeconds = 15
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

// Only retain display samples and one simulation frame. Calling step directly
// keeps forecasts independent of the flight log, peaks and balloon contacts.
class Projection {
  readonly start: number
  readonly origin: Frame
  readonly input: Input
  private end: Frame
  private samples: { time: number; position: Vec }[] = []
  private cursor?: Frame
  private visible: Vec[] = []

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
    if (this.end.landed || this.end.time >= horizon) return false
    const input = { ...this.input }
    if (this.end !== this.origin) input.main = input.drogue = false
    for (let i = 0; i < seconds / DT; i++) {
      const frame = step(run.config, this.end, input, run.physicsVersion)
      // Deployment buttons are one-shot commands, unlike held steering.
      input.main = input.drogue = false
      this.end = frame
      const done = frame.landed || frame.time >= horizon
      const stride = frame.main || frame.drogue ? 25 : 5
      if (done || i % stride === 0 || frame.events.length || i === seconds / DT - 1)
        this.samples.push({ time: frame.time, position: frame.position })
      if (done) break
    }
    this.cursor = undefined
    return true
  }

  from(frame: Frame) {
    if (frame !== this.cursor) {
      this.cursor = frame
      this.visible = [frame.position]
      for (const p of this.samples) if (p.time > frame.time) this.visible.push(p.position)
    }
    return this.visible
  }
}

type Cache = {
  projection?: Projection
  balloonFrame?: Frame
  targets?: Recording['targets']
  balloons?: Forecast['balloons']
  shown: Forecast
}
const forecasts = new WeakMap<Recording, Cache>()

function predictRocket(rec: Recorder, cache: Cache) {
  const prior = previousInput(rec)
  const command = rec.reviewing
    ? { ...(prior ?? emptyInput()), aim: rec.frame.aim, main: false, drogue: false }
    : rec.input
  if (!cache.projection?.matches(rec, command, prior)) {
    cache.projection = new Projection(rec, command)
    cache.projection.extend(rec.run, 30)
  }
  return cache.projection.from(rec.frame)
}

// Extend long flights a few simulated seconds per animation frame. Orbiting,
// zooming and redrawing the map reuse the same world-space path.
export function extendForecast(rec: Recorder) {
  const prediction = forecasts.get(rec.run)?.projection
  return !!prediction && !rec.frame.landed && prediction.extend(rec.run, 10)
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
    const points = Array.from({ length: steps + 1 }, (_, i) =>
      targetPosition(target, frame.time + (i * balloonSeconds) / steps),
    )
    return [{ id: target.id, points }]
  })
  return cache.balloons
}

export function forecast(rec: Recorder, view: Options): Forecast {
  if (!view.showPrediction && !view.showTargetPaths) return none
  let cache = forecasts.get(rec.run)
  if (!cache) {
    cache = { shown: none }
    forecasts.set(rec.run, cache)
  }
  const rocket =
    view.showPrediction && !rec.frame.landed && rec.frame.time < horizon
      ? predictRocket(rec, cache)
      : none.rocket
  const balloons = view.showTargetPaths ? predictBalloons(rec, cache) : none.balloons
  if (cache.shown.rocket !== rocket || cache.shown.balloons !== balloons)
    cache.shown = { rocket, balloons }
  return cache.shown
}
