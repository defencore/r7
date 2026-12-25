import { motorMatches } from '../flight/models.ts'
import type { Motor, Rocket } from '../types.ts'

const attr = (node: Element, key: string) => node.getAttribute(key)?.trim() ?? ''
const numeric = (node: Element, key: string) => Number(attr(node, key) || NaN)

/** Read the referenced RockSim profile. Dimensions and masses use mm and g. */
export function parseEmbeddedMotor(xml: string, rocket: Rocket): Motor {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Document type declarations are unsupported.')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.documentElement.localName !== 'engine-database' || doc.querySelector('parsererror'))
    throw new Error('Invalid embedded RockSim motor XML.')

  const engines = doc.querySelectorAll(':root > engine-list > engine')
  if (engines.length > 2000) throw new Error('Too many embedded motor profiles.')
  for (const engine of engines) {
    const motor: Motor = {
      id: crypto.randomUUID(),
      name: attr(engine, 'code'),
      manufacturer: attr(engine, 'mfg'),
      diameter: numeric(engine, 'dia') / 1000,
      length: numeric(engine, 'len') / 1000,
      mass: numeric(engine, 'initWt') / 1000,
      propellant: numeric(engine, 'propWt') / 1000,
      curve: [],
    }
    if (!motorMatches(rocket, motor)) continue
    const { diameter, length, mass, propellant, curve } = motor
    if (!(
      motor.manufacturer &&
      diameter > 0 &&
      diameter <= 1 &&
      length > 0 &&
      length <= 10 &&
      mass > 0 &&
      mass <= 1000 &&
      propellant >= 0 &&
      propellant <= mass
    )) {
      throw new Error('Check the embedded motor dimensions, propellant and total mass.')
    }

    const manual = (field: string) => /^(0|false)$/i.test(attr(engine, 'auto-calc-' + field))
    const masses: number[] | undefined = manual('mass') ? [] : undefined
    const centers: number[] | undefined = manual('cg') ? [] : undefined
    for (const point of engine.querySelectorAll(':scope > data > eng-data')) {
      const time = numeric(point, 't')
      const thrust = numeric(point, 'f')
      if (!(time >= 0 && time <= 3600 && thrust >= 0 && thrust <= 1e6))
        throw new Error('Invalid embedded motor thrust or time.')
      const previous = curve.at(-1)
      if (previous && time <= previous[0]) {
        if (time === previous[0] && thrust === previous[1]) continue
        throw new Error('Embedded motor sample times must increase.')
      }
      curve.push([time, thrust])
      masses?.push(numeric(point, 'm') / 1000)
      centers?.push(numeric(point, 'cg') / 1000)
    }
    if (curve.length < 2 || !curve.some(([, thrust]) => thrust > 0))
      throw new Error('The embedded motor has no usable thrust curve.')
    if (curve[0][0] > 0) {
      curve.unshift([0, 0])
      masses?.unshift(mass)
      centers?.unshift(centers[0])
    }
    // Keep the launch and burnout masses consistent with the header. Tolerate
    // rounding to the nearest milligram, then pin the endpoints exactly.
    const dry = mass - propellant
    if (masses && Math.abs(masses[0] - mass) <= 1e-6 && Math.abs(masses.at(-1)! - dry) <= 1e-6) {
      masses[0] = mass
      masses[masses.length - 1] = dry
      if (masses.every((m, i) => !i || m <= masses[i - 1])) motor.massSamples = masses
    }
    if (centers?.every((cg) => cg >= 0 && cg <= length)) motor.cgSamples = centers
    return motor
  }
  throw new Error('No embedded motor profile matches the design.')
}
