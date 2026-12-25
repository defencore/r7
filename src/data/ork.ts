import type { Fins, Part, Rocket } from '../types.ts'
import { readDesign, readEmbeddedCurve } from './archive.ts'
import { parseEmbeddedMotor } from './rse.ts'
import { estimateMass, finPoints } from './geometry.ts'
import { child, color, mountOffset, num, subcomponents, value } from './xml.ts'

export async function parseRocket(file: File): Promise<Rocket> {
  if (file.size > 32 * 1024 * 1024) throw new Error('OpenRocket files must be under 32 MB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  let xml: string
  try {
    xml = readDesign(bytes)
  } catch (error) {
    if (error instanceof Error && error.message.includes('32 MB')) throw error
    throw new Error('Unable to unpack the design. Choose a complete OpenRocket .ork file.')
  }
  return parseOrkXml(xml, file.name.replace(/\.ork$/i, ''), bytes)
}

const airframe = ['nosecone', 'transition', 'bodytube']
const assemblies = ['rocket', 'stage', 'parallelstage', 'podset']

/** Read the design only. Stored simulation results and extensions have no role
 * in the R7 simulation. Multiple stages remain joined for the entire flight. */
export function parseOrkXml(
  xml: string,
  fallbackName = 'Imported rocket',
  archive?: Uint8Array,
): Rocket {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Document type declarations are unsupported.')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const root = doc.documentElement
  const design = root.localName === 'openrocket' ? child(root, 'rocket') : root
  if (!design || design.localName !== 'rocket' || doc.getElementsByTagName('parsererror').length) {
    throw new Error(
      'Invalid OpenRocket XML. Choose a model with a rocket and at least one body section.',
    )
  }

  const parts: Part[] = []
  const fins: Fins[] = []
  const usedIds = new Set<string>()
  let diameter = 0
  let length = 0
  let nose: Element | undefined
  let accent: string | undefined
  let chuteDiameter = 0
  let serial = 0
  const motorConfig = [...design.children].find(
    (n) => n.localName === 'motorconfiguration' && n.getAttribute('default') === 'true',
  )
  const motors = [...design.querySelectorAll('motormount > motor')]
  const motor =
    motors.find((m) => m.getAttribute('configid') === motorConfig?.getAttribute('configid')) || motors[0]
  const motorDiameter = motor && num(motor, 'diameter')
  const motorLength = motor && num(motor, 'length')
  const mount = motor?.parentElement
  let motorMountEnd: number | undefined

  // Look for the first dimension explicit enough to resolve adjacent "auto"
  // radii in legacy files. Current versions often store "auto 0.0125".
  const sections = [...design.querySelectorAll('bodytube, nosecone, transition')]
  const radii = sections.map((n) =>
    Math.max(num(n, 'radius'), num(n, 'aftradius'), num(n, 'foreradius')),
  )
  const reference = radii.find((r) => r > 0)
  if (!reference || reference > 5)
    throw new Error('The body radius is missing or outside the supported range.')

  function visit(
    node: Element,
    base: number,
    parentLength: number,
    parentRadius: number,
    cursor: number,
    depth: number,
  ): number {
    if (++serial > 2000 || depth > 60) throw new Error('This model has too many nested components.')
    const type = node.localName
    const assembly = assemblies.includes(type)
    const outer = airframe.includes(type)
    const points = finPoints(node)
    const count = num(node, 'fincount', num(node, 'instancecount', 1))
    const size = points ? points.at(-1)![0] : num(node, 'length', num(node, 'packedlength'))
    const offset = mountOffset(node, size, base, parentLength, assembly || outer ? cursor : base)
    if (mount?.parentElement === node) {
      const end = offset + size + num(mount, 'overhang')
      if (end > 0 && end <= 100) motorMountEnd = end
    }
    const radius = num(node, 'radius', num(node, 'aftradius', num(node, 'outerradius', parentRadius)))
    if (!(
      size >= 0 &&
      size <= 100 &&
      Math.abs(offset) <= 100 &&
      radius >= 0 &&
      radius <= 5 &&
      count >= 1 &&
      count <= 256 &&
      Number.isInteger(count)
    )) {
      throw new Error(`Unsupported dimensions or component count in ${value(node, 'name') || type}.`)
    }
    if (outer) {
      length = Math.max(length, offset + size)
      diameter = Math.max(diameter, 2 * radius, 2 * num(node, 'foreradius'))
    }
    if (type === 'nosecone' && !nose) nose = node
    if (type === 'parachute') chuteDiameter = Math.max(chuteDiameter, num(node, 'diameter'))
    if (points && !accent) accent = color(node)

    const first = parts.length
    const name = value(node, 'name') || type
    let id = value(node, 'id') || 'part-' + serial
    while (usedIds.has(id)) id += '-' + serial
    usedIds.add(id)
    const override = num(node, 'overridemass', -1)
    const whole =
      override >= 0 &&
      (assembly ||
        value(node, 'overridesubcomponentsmass') === 'true' ||
        value(node, 'overridesubcomponents') === 'true')
    if (!assembly) {
      let mass = estimateMass(node, size, parentRadius, count, points)
      if (whole) mass = 0
      if (!(mass >= 0 && mass <= 1e4)) throw new Error(`Invalid dry mass for ${name}.`)
      parts.push({ id, name, type, mass, offset, length: size })
      if (points)
        fins.push({
          id,
          name,
          freeform: type === 'freeformfinset',
          count,
          offset,
          points,
          rotation: (num(node, 'angleoffset', num(node, 'rotation')) * Math.PI) / 180,
        })
    }

    let end = offset
    for (const component of subcomponents(node)) {
      const next = visit(component, offset, size, radius, end, depth + 1)
      if (airframe.includes(component.localName) || component.localName === 'stage')
        end = Math.max(end, next)
    }
    if (whole && parts[first]) {
      // Keep the specified total while retaining one load entry per part.
      const group = parts.slice(first)
      const sum = group.reduce((s, p) => s + p.mass, 0)
      if (sum > 0 && assembly)
        group.forEach((p) => {
          p.mass *= override / sum
        })
      else if (sum > override)
        group.forEach((p) => {
          p.mass *= override / sum
        })
      else parts[first].mass += override - sum
    }
    return assembly ? end : offset + size
  }

  visit(design, 0, 0, reference, 0, 0)
  const dryMass = parts.reduce((sum, part) => sum + part.mass, 0)
  if (!(
    dryMass > 0 &&
    dryMass <= 1e4 &&
    length > 0 &&
    length <= 100 &&
    diameter > 0 &&
    diameter <= 10
  )) {
    throw new Error('Check body length, diameter and dry mass in OpenRocket before importing.')
  }
  const cd = num(design, 'overridecd')
  const noseComponent = nose as Element | undefined
  const rocket: Rocket = {
    id: value(design, 'id') || crypto.randomUUID(),
    name: value(design, 'name') || fallbackName,
    length,
    diameter,
    dryMass,
    parts,
    fins,
    color: (noseComponent && color(noseComponent)) || accent || '#f4531a',
    noseLength: noseComponent ? num(noseComponent, 'length') : 0,
    noseShape: noseComponent ? value(noseComponent, 'shape') || 'ogive' : 'none',
    motor: motor ? value(motor, 'designation') || undefined : undefined,
    motorManufacturer: motor ? value(motor, 'manufacturer') || undefined : undefined,
    motorDiameter: motorDiameter > 0 ? motorDiameter : undefined,
    motorLength: motorLength > 0 ? motorLength : undefined,
    motorMountEnd,
    chuteDiameter: chuteDiameter > 0 && chuteDiameter <= 100 ? chuteDiameter : undefined,
    cd: cd > 0 && cd <= 10 ? cd : undefined,
  }
  const digest = motor && value(motor, 'digest')
  if (archive && digest) {
    const profile = readEmbeddedCurve(archive, digest)
    if (profile !== undefined) rocket.embeddedMotor = parseEmbeddedMotor(profile, rocket)
  }
  return rocket
}
