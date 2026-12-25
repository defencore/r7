import { defaultServo } from '../physics/servo.ts'
import { motors, rockets } from '../data/examples.ts'
import type { Catalog } from '../data/catalog.ts'
import type { Config, Motor, Rocket } from '../types'
import { defaultSite } from './site.ts'

const normalized = (text = '') => text.replace(/\s+/g, '').toUpperCase()
// A designation can include an ejection delay even when the profile omits it.
// Preserve propellant codes and other non-delay suffixes.
const withoutDelay = (name: string) =>
  /[A-Z]\d/.test(name) ? name.replace(/-(?:\d+(?:\.\d+)?|P|PLUGGED)$/, '') : name

function motorCriteria(rocket: Rocket) {
  const designation = normalized(rocket.motor)
  const base = withoutDelay(designation)
  const brand = normalized(rocket.motorManufacturer)
  // RASP dimensions may be rounded to the nearest millimetre.
  const fits = (expected: number | undefined, actual: number) =>
    expected === undefined || Math.abs(expected - actual) <= 0.0005
  return {
    named: (m: Motor) => {
      const name = normalized(m.name)
      return (
        !!designation && (name === designation || name === base || withoutDelay(name) === designation)
      )
    },
    exact: (m: Motor) => normalized(m.name) === designation,
    diameter: (m: Motor) => fits(rocket.motorDiameter, m.diameter),
    length: (m: Motor) => fits(rocket.motorLength, m.length),
    manufacturer: (m: Motor) => !brand || normalized(m.manufacturer) === brand,
  }
}

export function motorMatches(rocket: Rocket, motor: Motor): boolean {
  const match = motorCriteria(rocket)
  return match.named(motor) && match.diameter(motor) && match.length(motor) && match.manufacturer(motor)
}

function prefer(options: Motor[], matches: (m: Motor) => boolean) {
  const found = options.filter(matches)
  return found.length ? found : options
}

export function preset(rocket: Rocket, available: Motor[]) {
  const match = motorCriteria(rocket)
  const named = available.filter(match.named)
  // Keep catalog order for ties. A fallback remains identifiable via motorMatches.
  let options = named.length ? named : available.filter((m) => m.diameter < rocket.diameter)
  options = prefer(options, match.diameter)
  options = prefer(options, match.length)
  options = prefer(options, match.manufacturer)
  return {
    rocket,
    motor: rocket.embeddedMotor ?? options.find(match.exact) ?? options[0] ?? available[0],
    railLength: Math.round(rocket.length * 12) / 10,
    finIds: rocket.fins.filter((set) => set.freeform).map((set) => set.id),
  }
}

export function selectRocket(current: Config, rocket: Rocket, catalog: Catalog): Config {
  const selection = preset(rocket, [...catalog.motors].reverse())
  const config: Config = {
    ...current,
    ...selection,
    main: { ...current.main, diameter: rocket.chuteDiameter ?? 0.6 },
    control: selection.finIds.length ? current.control : 'off',
  }
  if (rocket.id !== current.rocket.id) {
    delete config.hingePercent
    delete config.finRouting
    delete config.finShiftMm
  } else if (current.finShiftMm) {
    config.rocket = current.rocket
  }
  return config
}

// A replay can use an archived import. A new setup must have selectable parts.
export function availableSetup(current: Config, catalog: Catalog): Config {
  if (!catalog.rockets.some((r) => r.id === current.rocket.id))
    return selectRocket(current, catalog.rockets[0], catalog)
  if (
    current.motor.id !== current.rocket.embeddedMotor?.id &&
    !catalog.motors.some((m) => m.id === current.motor.id)
  )
    return { ...current, motor: preset(current.rocket, [...catalog.motors].reverse()).motor }
  return current
}

export function defaults(): Config {
  return {
    ...preset(rockets[0], motors),
    launcher: 'rail',
    ground: true,
    siteAltitude: 0,
    elevation: 82,
    azimuth: 90,
    airAltitude: 100,
    airSpeed: 10,
    ...defaultSite,
    windSpeed: 2,
    windAzimuth: 90,
    recovery: 'single',
    main: { diameter: rockets[0].chuteDiameter ?? 0.6, trigger: 'apogee', time: 8, altitude: 65 },
    drogue: { diameter: 0.25, trigger: 'apogee', time: 6, altitude: 120 },
    control: 'off',
    finLimit: 20,
    servo: { ...defaultServo },
    waypoints: [
      { x: 20, y: 100, z: 0 },
      { x: 65, y: 175, z: 0 },
    ],
  }
}

export const balloonHeight = 20
export const maxBalloonSpeed = 5000
export type Target = {
  id: string
  color: string
  motion: 'steady' | 'random'
  speed: number
  bearing: number
  altitude: number
  east: number
  north: number
}

export function balloon(index: number): Target {
  return {
    id: crypto.randomUUID(),
    color: ['#fc5931', '#3565bb', '#f2aa15', '#00a18f'][index % 4],
    motion: 'steady',
    speed: 3,
    bearing: index % 2 ? 90 : 270,
    altitude: 115 + index * 24,
    east: (index % 2 ? -1 : 1) * (95 + index * 18),
    north: 230 + index * 20,
  }
}

// Each random-looking path is seeded and continuous so it also plays backward.
export function targetPosition(target: Target, t: number) {
  const bearing = (target.bearing * Math.PI) / 180
  const phase = target.id.charCodeAt(0) * 0.65
  const random = target.motion === 'random'
  const drift = random ? 24 * (Math.sin(t * 0.23 + phase) - Math.sin(phase)) : 0
  const travel = target.speed * t
  return {
    x: target.east + Math.sin(bearing) * travel + drift,
    y: Math.max(
      balloonHeight / 2,
      target.altitude + (random ? 15 * (Math.sin(0.38 * t + phase) - Math.sin(phase)) : 0),
    ),
    z: -target.north - Math.cos(bearing) * travel + drift * 0.45,
  }
}

export const compass = (degrees: number) =>
  ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(degrees / 45) % 8]

export const fixed = (v: number, digits = 1) => v.toFixed(digits)
export function clock(t: number) {
  const cs = Math.round(t * 100)
  const pad = (value: number) => String(value).padStart(2, '0')
  return pad(Math.floor(cs / 6000)) + ':' + pad(Math.floor(cs / 100) % 60) + '.' + pad(cs % 100)
}
