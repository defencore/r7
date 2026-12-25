import { ended } from '../physics/clock.ts'
import { recordEvents, type FlightEvent } from './events.ts'
import { mixControls } from '../physics/routing.ts'
import { CURRENT_PHYSICS, DT, initialFrame, step, type PhysicsVersion } from '../physics/index.ts'
import { defaultServo, moveFins } from '../physics/servo.ts'
import { airframe } from '../physics/airframe.ts'
import { angleSteps, nudgeAngle } from '../physics/angles.ts'
import type { AngleTarget, Config, FinAxes, Frame, Input } from '../types.ts'
import { maxBalloonSpeed, type Target } from './models.ts'
import { touchesBalloon, type Contact } from './contacts.ts'
import { positionFins } from '../vehicle/finPositions.ts'

export const emptyInput = (): Input => ({
  pitch: 0,
  yaw: 0,
  roll: 0,
  power: 1,
  main: false,
  drogue: false,
})
export interface Recording {
  physicsVersion: PhysicsVersion
  config: Config
  targets: Target[]
  contacts: Map<string, Contact>
  id: number
  frames: Frame[]
  inputs: (Input & { index: number })[]
  events: FlightEvent[]
}

export function createRecording(
  config: Config,
  targets: Target[],
  physicsVersion: PhysicsVersion = CURRENT_PHYSICS,
  id = 0,
): Recording {
  // Old recordings always moved the fins instantly, even when reopened
  // alongside a newer setup with a different servo selection.
  if (physicsVersion < 5) config = { ...config, servo: { ...defaultServo, model: 'instant' } }
  // A missing map on a saved flight denotes the original root-relative pivots.
  if (!id && !config.hingePercent) config = { ...config, hingePercent: {} }
  // Apply the current limit to setups, keeping recorded paths intact during replay.
  if (!id && targets.some((target) => target.speed > maxBalloonSpeed)) {
    targets = targets.map((target) =>
      target.speed > maxBalloonSpeed ? { ...target, speed: maxBalloonSpeed } : target,
    )
  }
  return {
    physicsVersion,
    config,
    targets,
    contacts: new Map(),
    id,
    frames: [initialFrame(config, physicsVersion)],
    events: [],
    inputs: [],
  }
}

// Live play and cache restoration both generate the same timeline. Contact
// events are visual only and have no effect on the next physics step.
export function appendFrame(run: Recording, input: Input) {
  const previous = run.frames.at(-1)!
  const frame = step(run.config, previous, input, run.physicsVersion)
  for (const [i, target] of run.targets.entries()) {
    if (run.contacts.has(target.id)) continue
    if (touchesBalloon(run.config.rocket, target, previous, frame)) {
      run.contacts.set(target.id, { time: frame.time, index: run.frames.length })
      frame.events.push(`Balloon ${i + 1} popped`)
    }
  }
  if (frame.time >= 600 && !ended(frame)) frame.events.push('10-minute simulation limit')
  run.frames.push(frame)
  recordEvents(run.events, previous, frame, run.physicsVersion)
  return frame
}

type Peaks = Readonly<{
  altitude: number
  altitudeTime: number
  speed: number
  g: number
  lateralG: number
  fin: number
  range: number
}>

// The cursor walks recorded samples before extending the flight. Changes to
// controls never silently overwrite saved frames while the pilot is reviewing.
export class Recorder {
  run: Recording
  saved: Recording[] = []
  index = 0
  playing = false
  rate = 1
  input = emptyInput()
  angleStep = 60
  private guidePreview?: ReturnType<typeof moveFins>
  private remainder = 0
  private serial = 0
  private peakFrames?: Frame[]
  private peakHistory: Peaks[] = []
  constructor(config: Config, targets: Target[] = []) {
    this.run = createRecording(config, targets)
  }
  restore(current: Recording, history: Recording[], cursor: number) {
    this.run = current
    this.saved = history
    this.serial = Math.max(current.id, ...history.map((r) => r.id))
    this.seek(cursor * DT)
  }
  get controls() {
    if (this.reviewing || this.complete) return this.frame
    if (!this.started && this.run.config.servo.model === 'instant')
      return mixControls(this.run.config, this.input)
    return { ...(this.guidePreview ?? this.frame), power: this.input.power }
  }
  get angleTarget() {
    return this.reviewing || this.complete ? this.frame.aim : this.input.aim
  }
  private setAim(aim?: AngleTarget) {
    if (aim) this.input.aim = aim
    else delete this.input.aim
    // Keep time zero editable until launch. Later changes take effect at
    // the next sample and must never rewrite earlier frames.
    if (!this.started) {
      if (aim) this.frame.aim = aim
      else delete this.frame.aim
    }
  }
  setAngleMode(enabled: boolean) {
    if (this.reviewing || this.complete || this.run.config.control !== 'manual') return
    this.input.pitch = this.input.yaw = this.input.roll = 0
    if (enabled) this.holdCurrent()
    else this.setAim()
  }
  holdCurrent() {
    if (this.reviewing || this.complete || this.run.config.control !== 'manual') return
    const { direction, referenceRight, bank } = this.frame
    this.setAim({ direction, referenceRight, bank, stepMinutes: this.angleStep })
  }
  setAngleStep(minutes: number) {
    if (this.reviewing || this.complete || !angleSteps.includes(minutes)) return
    this.angleStep = minutes
    if (this.input.aim) this.setAim({ ...this.input.aim, stepMinutes: minutes })
  }
  nudge(axis: keyof FinAxes, sign: -1 | 1) {
    if (!this.input.aim || this.reviewing || this.complete || this.frame.main || this.frame.drogue)
      return
    this.setAim(nudgeAngle(this.input.aim, axis, sign))
  }
  release() {
    const { power, aim } = this.input
    this.input = { ...emptyInput(), power }
    if (aim) this.input.aim = aim
  }
  get frame() {
    return this.run.frames[this.index]
  }
  // Recordings only append frames. Scan each new sample once, including those
  // skipped between renders, and look up earlier peaks directly during replay.
  get peaks() {
    const { frames } = this.run
    if (this.peakFrames !== frames) {
      this.peakFrames = frames
      this.peakHistory = []
    }
    const history = this.peakHistory
    for (let i = history.length; i <= this.index; i++) {
      const { position, time, speed, g, lateralG, maxFinLoad } = frames[i]
      const prev = history[i - 1]
      const higher = !prev || position.y > prev.altitude
      history.push({
        altitude: higher ? position.y : prev.altitude,
        altitudeTime: higher ? time : prev.altitudeTime,
        speed: Math.max(prev?.speed ?? 0, speed),
        g: Math.max(prev?.g ?? 0, g),
        lateralG: Math.max(prev?.lateralG ?? 0, lateralG),
        fin: Math.max(prev?.fin ?? 0, maxFinLoad),
        range: Math.max(prev?.range ?? 0, Math.hypot(position.x, position.z)),
      })
    }
    return history[this.index]
  }
  get latest() {
    return this.run.frames.at(-1)!
  }
  get reviewing() {
    return this.index < this.run.frames.length - 1
  }
  get started() {
    return this.run.id !== 0
  }
  get complete() {
    return ended(this.latest) || this.latest.time >= 600
  }
  private archive() {
    this.guidePreview = undefined
    const current = this.run
    if (current.frames.length > 1) {
      this.saved = [current, ...this.saved.filter((s) => s !== current)].slice(0, 5)
    }
    this.pause()
  }
  // Aiming, shifting a row and moving a hinge preserve keys and actuator travel.
  // Keep the setup's identity, replacing only the configuration and initial pose.
  configure(patch: Partial<Config>) {
    const config = { ...this.run.config, ...patch }
    const moving = 'finShiftMm' in patch
    if (moving) Object.assign(config, positionFins(config.rocket, patch.finShiftMm))
    if (
      this.started ||
      Object.keys(patch).some((k) => !['azimuth', 'elevation', 'hingePercent', 'finShiftMm'].includes(k))
    )
      return this.reset(config)
    this.run.config = config
    if (!moving && patch.azimuth === undefined && patch.elevation === undefined) {
      this.run.frames = [{ ...this.frame }]
      return
    }
    const { pitch, yaw, roll, power, servo } = this.frame
    const frame = initialFrame(config, this.run.physicsVersion)
    Object.assign(frame, { pitch, yaw, roll, power })
    if (servo) frame.servo = servo
    this.run.frames = [frame]
    if (this.input.aim) {
      if (patch.azimuth !== undefined || patch.elevation !== undefined) this.holdCurrent()
      else frame.aim = this.input.aim
    }
  }
  reset(config = this.run.config, targets = this.run.targets) {
    // Setup changes shallow-copy the current config. Keep an explicitly
    // selected servo, but don't inherit the legacy replay override.
    if (this.run.physicsVersion < 5 && config.servo === this.run.config.servo) {
      config = { ...config, servo: { ...defaultServo } }
    }
    this.archive()
    this.run = createRecording(config, targets)
    this.index = 0
    if (this.input.aim) {
      if (config.control === 'manual') this.holdCurrent()
      else this.setAim()
    }
  }
  open(recording: Recording, time = 0) {
    if (recording !== this.run) {
      // Free the selected flight's slot before archive applies the five-flight limit.
      this.saved = this.saved.filter((s) => s !== recording)
      this.archive()
      this.run = recording
      this.input.power = this.latest.power
      this.setAim(this.latest.aim)
      if (this.input.aim) this.angleStep = this.input.aim.stepMinutes
    }
    this.seek(time)
  }
  seek(t: number) {
    this.pause()
    this.index = Math.min(Math.max(Math.round(t / DT), 0), this.run.frames.length - 1)
  }
  toggle() {
    if (this.playing) return this.pause()
    if (!this.started) {
      this.remainder = 0
      this.guidePreview = undefined
      this.run.id = ++this.serial
      this.run.frames[0].power = this.input.power
    }
    if (this.complete && !this.reviewing) this.index = 0
    this.playing = true
  }
  pause() {
    this.playing = false
    this.release()
    this.remainder = 0
  }
  // Run the actuator only, at real time, without advancing the flight clock.
  private previewFins(seconds: number) {
    const { config, frames } = this.run
    if (config.control !== 'manual' || config.servo.model === 'instant' || !config.finIds.length)
      return false
    const frame = frames[0]
    const start = this.guidePreview ?? frame
    const request = mixControls(config, this.input)
    // A settled preview needs no new frame even when a key remains down.
    // Keep the same frame so the projected flight stays cached as well.
    const differs = ({ pitch, yaw, roll }: FinAxes) =>
      pitch !== request.pitch || yaw !== request.yaw || roll !== request.roll
    if (!differs(start) && !start.servo?.pending?.some(differs)) return false
    this.remainder += seconds
    if (this.remainder < DT - 1e-10) return false
    const geometry = airframe(config)
    let current: ReturnType<typeof moveFins> = start
    while (this.remainder >= DT - 1e-10) {
      this.remainder = Math.max(0, this.remainder - DT)
      current = moveFins(config, geometry, { ...current, finReference: frame.finReference }, request, DT)
    }
    // On a guide the flight always starts centered. Never feed test motion
    // or a delayed preview command into the recording or its forecast.
    if (frame.onGuide) this.guidePreview = current
    else frames[0] = { ...frame, ...current }
    return current.pitch !== start.pitch || current.yaw !== start.yaw || current.roll !== start.roll
  }
  tick(seconds: number) {
    if (!this.started) return this.previewFins(seconds)
    if (!this.playing) return false
    this.remainder += seconds * this.rate
    // Use the same tolerance at entry and on subsequent samples. A tiny
    // rounding deficit after a long tick must not swallow a one-step input.
    const due = DT - 1e-10
    if (this.remainder < due) return false
    while (this.remainder >= due) {
      this.remainder = Math.max(0, this.remainder - DT)
      if (!this.reviewing) {
        if (this.complete) {
          this.pause()
          break
        }
        // Retain input changes to reproduce the exact samples after a reload.
        const prior = this.run.inputs.at(-1)
        const i = this.input
        if (
          !prior ||
          prior.legacyAxes !== i.legacyAxes ||
          prior.aim !== i.aim ||
          prior.pitch !== i.pitch ||
          prior.yaw !== i.yaw ||
          prior.roll !== i.roll ||
          prior.power !== i.power ||
          prior.main !== i.main ||
          prior.drogue !== i.drogue
        ) {
          this.run.inputs.push({ ...i, index: this.index })
        }
        appendFrame(this.run, i)
        this.input.main = this.input.drogue = false
      }
      this.index++
      if (!this.reviewing && this.complete) {
        this.pause()
        break
      }
    }
    return true
  }
}
