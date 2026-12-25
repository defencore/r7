import { ended } from '../physics/clock.ts'
import type { AngleTarget, Config, Frame } from '../types.ts'
import type { Catalog } from '../data/catalog.ts'
import { originalRocket, positionFins } from '../vehicle/finPositions.ts'
import { CURRENT_PHYSICS, physicsVersions } from '../physics/index.ts'
import { defaultServo } from '../physics/servo.ts'
import { appendFrame, createRecording, emptyInput, Recorder, type Recording } from './recorder.ts'
import { defaultSite, moveOnMap } from './site.ts'
import type { View } from '../scene/camera.ts'

const key = 'r7.session.v1'
type StoredRun = Pick<Recording, 'id' | 'targets' | 'inputs'> & {
  version?: number
  config: Omit<
    Config,
    'rocket' | 'motor' | 'siteLatitude' | 'siteLongitude' | 'ground' | 'siteAltitude' | 'servo'
  > & {
    rocket: string
    motor: string
    siteLatitude?: number
    siteLongitude?: number
    ground?: boolean
    siteAltitude?: number
    servo?: Config['servo']
  }
  initialPower: number
  initialAim?: AngleTarget
  initialFins?: Pick<Frame, 'pitch' | 'yaw' | 'roll' | 'servo'>
  count: number
}
interface StoredSession {
  current: StoredRun
  previous: StoredRun[]
  archived?: Catalog
  cursor: number
  rate: number
  power: number
  angleStep?: number
  aim?: AngleTarget
  viewVersion?: number
  view: View
}

function compact(run: Recording): StoredRun {
  const { config, targets, inputs, id } = run
  const { pitch, yaw, roll, servo } = run.frames[0]
  return {
    version: run.physicsVersion,
    config: { ...config, rocket: config.rocket.id, motor: config.motor.id },
    targets,
    inputs,
    id,
    initialPower: run.frames[0].power,
    initialAim: run.frames[0].aim,
    initialFins: id && servo ? { pitch, yaw, roll, servo } : undefined,
    count: run.frames.length,
  }
}

function rebuild(data: StoredRun, library: Catalog): Recording | undefined {
  const rocket = library.rockets.find((r) => r.id === data.config.rocket)
  const motor =
    rocket?.embeddedMotor?.id === data.config.motor
      ? rocket.embeddedMotor
      : library.motors.find((m) => m.id === data.config.motor)
  if (!rocket || !motor || !Array.isArray(data.inputs) || data.count > 60001 || data.count < 1) return
  // Recordings made before geographic coordinates only have offsets in the atlas.
  const { siteEast = 0, siteNorth = 0, siteLatitude, siteLongitude } = data.config
  const site =
    typeof siteLatitude === 'number' &&
    Math.abs(siteLatitude) <= 90 &&
    typeof siteLongitude === 'number' &&
    Math.abs(siteLongitude) <= 180
      ? { siteEast, siteNorth, siteLatitude, siteLongitude }
      : moveOnMap(defaultSite, siteEast, siteNorth)
  // Never recalculate an existing flight with a newer motion model.
  // A setup waiting on the pad, however, starts with the current integrator.
  const version = data.id ? (data.version ?? 2) : CURRENT_PHYSICS
  const physicsVersion =
    version < 3 ? 2 : (physicsVersions.find((v) => v === version) ?? CURRENT_PHYSICS)
  const config = {
    ...data.config,
    ...site,
    ...(data.config.finShiftMm ? positionFins(rocket, data.config.finShiftMm) : { rocket }),
    motor,
    ground: data.config.ground ?? true,
    siteAltitude: data.config.siteAltitude ?? 0,
    servo: data.config.servo ?? { ...defaultServo },
  }
  const run = createRecording(config, data.targets, physicsVersion, data.id)
  run.frames[0].power = data.initialPower ?? 1
  if (data.initialAim) run.frames[0].aim = data.initialAim
  if (physicsVersion >= 5 && data.initialFins) {
    const { pitch, yaw, roll, servo } = data.initialFins
    Object.assign(run.frames[0], { pitch, yaw, roll, servo })
  }
  run.inputs =
    data.version === undefined ? data.inputs.map((i) => ({ ...i, legacyAxes: true })) : data.inputs
  let next = 0,
    input = emptyInput()
  for (let index = 0; index < data.count - 1; index++) {
    if (run.inputs[next]?.index === index) input = run.inputs[next++]
    if (ended(appendFrame(run, input))) break
  }
  return run
}

// Keep one copy of each removed design or profile while a recording needs it.
function missingItems<T extends { id: string }>(used: T[], available: T[]) {
  const missing = new Map<string, T>()
  for (const item of used) {
    if (!available.some((entry) => entry.id === item.id)) missing.set(item.id, item)
  }
  return [...missing.values()]
}

export function sessionData(rec: Recorder, view: View, catalog?: Catalog, limit = 5): StoredSession {
  const previous = rec.saved.filter((r) => r !== rec.run).slice(0, limit)
  const runs = [rec.run, ...previous]
  let archived: Catalog | undefined
  if (catalog) {
    const rockets = missingItems(
      runs.map((r) => originalRocket(r.config.rocket)),
      catalog.rockets,
    )
    const motors = missingItems(
      runs
        .filter((r) => r.config.motor.id !== r.config.rocket.embeddedMotor?.id)
        .map((r) => r.config.motor),
      catalog.motors,
    )
    if (rockets.length || motors.length) archived = { rockets, motors }
  }
  return {
    current: compact(rec.run),
    previous: previous.map(compact),
    archived,
    cursor: rec.index,
    rate: rec.rate,
    power: rec.input.power,
    angleStep: rec.angleStep,
    aim: rec.input.aim,
    viewVersion: 2,
    view,
  }
}

export function resume(data: StoredSession, catalog: Catalog) {
  const library = data.archived
    ? {
        rockets: [...catalog.rockets, ...data.archived.rockets],
        motors: [...catalog.motors, ...data.archived.motors],
      }
    : catalog
  const current = rebuild(data.current, library)
  if (!current) return
  const previous = data.previous
    .slice(0, 5)
    .map((d) => rebuild(d, library))
    .filter((r): r is Recording => !!r)
  const rec = new Recorder(current.config, current.targets)
  const cursor = Number.isInteger(data.cursor) ? data.cursor : current.frames.length - 1
  rec.restore(current, previous, cursor)
  rec.rate = data.rate
  rec.input.power = data.power
  rec.angleStep = data.angleStep ?? rec.angleStep
  if (data.aim && current.config.control === 'manual') rec.input.aim = data.aim
  // The app used to save the full preset on first render, even when the
  // user never opened Settings. Only migrate that exact combination once.
  const view = { ...data.view }
  if (
    data.viewVersion === undefined &&
    view.showPrediction === false &&
    view.showTargetPaths === false
  ) {
    const oldPreset = [
      'showMap',
      'showFirstPerson',
      'showGuide',
      'showTrail',
      'showLeadPoints',
      'showWind',
    ] as const
    if (oldPreset.every((key) => view[key] === true)) {
      for (const key of oldPreset) view[key] = false
    }
  }
  return { rec, view }
}

export function readSession(library: Catalog) {
  try {
    const data = localStorage.getItem(key)
    if (data) return resume(JSON.parse(data), library)
  } catch {
    /* Storage can be unavailable. */
  }
}

export function saveSession(rec: Recorder, view: View, catalog: Catalog, allowTrim = true) {
  for (let limit = Math.min(5, rec.saved.length); limit >= 0; limit--) {
    try {
      localStorage.setItem(key, JSON.stringify(sessionData(rec, view, catalog, limit)))
      return true
    } catch {
      if (!allowTrim) return false
    }
  }
  return false
}
