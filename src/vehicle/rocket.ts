import * as THREE from 'three'
import { finAngle, finKey, finSide, type Command } from '../physics/fins'
import { finCenter } from '../physics/inertia'
import type { Fins, Frame, Rocket } from '../types'
import { addMesh, cylinder, paint } from './primitives'
import { bodyPaint } from './paint'

function noseGeometry(shape: string, length: number, radius: number) {
  const profile: THREE.Vector2[] = []
  const kind = shape.toLowerCase()
  for (let step = 0; step <= 32; step++) {
    const t = step / 32
    let r: number
    if (kind.includes('conic')) r = 1 - t
    else if (kind.includes('ellip')) r = Math.sqrt(1 - t * t)
    else if (kind.includes('power')) r = Math.sqrt(1 - t)
    else if (kind.includes('haack')) {
      const theta = Math.acos(2 * t - 1)
      r = Math.sqrt((theta - Math.sin(2 * theta) / 2) / Math.PI)
    } else {
      const rho = (length * length + radius * radius) / (2 * radius)
      r = (Math.sqrt(rho * rho - (length * t) ** 2) + radius - rho) / radius
    }
    profile.push(new THREE.Vector2(Math.max(0, r) * radius, length * t))
  }
  return new THREE.LatheGeometry(profile, 48)
}

interface FinHinge {
  pivot: THREE.Group
  id: string
  key: string
  angle: number
  offset: number
}
const controlSurfaces = new WeakMap<THREE.Group, FinHinge[]>()

// The hinge axis is local +X (out from the airframe). Project each command
// onto that fin's normal; opposing fins rotate in opposite local directions.
export function setDeflections(
  group: THREE.Group,
  selectedIds: string[],
  command: Command,
  limit: number,
  flow?: Frame['finFlow'],
  finReference?: number,
) {
  for (const { pivot, id, key, angle, offset } of controlSurfaces.get(group) ?? []) {
    // Leave the mount on the body. Seeking to an earlier frame restores its blade.
    pivot.visible = !flow?.[key]?.detached
    const side = finSide(offset, finReference)
    const deflection = selectedIds.includes(id) ? finAngle(angle, command, limit, side) : 0
    // The model's positive radial axis is opposite the v8 control convention.
    pivot.rotation.x = THREE.MathUtils.degToRad(finReference === undefined ? deflection : -deflection)
  }
}

function addFins(
  body: THREE.Group,
  model: Rocket,
  set: Fins,
  hinges: FinHinge[],
  accent: THREE.Material,
  metal: THREE.Material,
) {
  if (set.points.length < 3) return
  const radius = model.diameter / 2
  const thickness = radius * 0.11
  const chord = Math.max(...set.points.map(([x]) => x))
  const center = chord * 0.47
  const shape = new THREE.Shape(
    set.points.map(([aft, outward]) => new THREE.Vector2(outward, center - aft)),
  )
  const skin = new THREE.ExtrudeGeometry(shape, {
    depth: thickness * 0.72,
    bevelThickness: thickness * 0.14,
    bevelSize: thickness * 0.24,
    bevelSegments: 1,
  })
  skin.translate(0, 0, -thickness * 0.36)
  const base = new THREE.BoxGeometry(radius * 0.12, chord * 0.86, thickness * 2)
  const { offset } = finCenter(model, set)
  for (let i = 0; i < set.count; i++) {
    const mount = new THREE.Group()
    // Keep the model's real mounting angle, including zero on cruciform fins.
    const angle = set.rotation + (i * Math.PI * 2) / set.count
    mount.rotation.y = angle
    mount.position.y = model.length - set.offset - center
    body.add(mount)
    const pivot = new THREE.Group()
    mount.add(pivot)
    pivot.position.x = radius * 0.975
    addMesh(pivot, skin, accent)
    addMesh(mount, base, metal, radius)
    if (set.freeform) hinges.push({ pivot, id: set.id, key: finKey(set.id, i + 1), angle, offset })
  }
}

/** Local origin is the tail plane. Body extends up the Y axis, dimensions in m. */
export function createRocket(model: Rocket) {
  const body = new THREE.Group()
  body.name = model.name
  const r = model.diameter / 2
  const nose = THREE.MathUtils.clamp(model.noseLength, 0, model.length * 0.98)
  const length = model.length - nose
  const accent = paint(model.color, 0.03, 0.35)
  const graphite = paint('#253143', 0.14)
  const metal = paint('#98a5b4', 0.42)
  const white = new THREE.MeshStandardMaterial({ map: bodyPaint(model), roughness: 0.5 })
  addMesh(body, new THREE.CylinderGeometry(r, r, length, 48, 1, false, -Math.PI), white, 0, length / 2)
  if (nose > 0) addMesh(body, noseGeometry(model.noseShape, nose, r), accent, 0, length)

  const hinges: FinHinge[] = []
  for (const set of model.fins) addFins(body, model, set, hinges, accent, graphite)
  controlSurfaces.set(body, hinges)

  cylinder(body, metal, r * 1.02, r * 1.02, r * 0.18, r * 0.12)
  cylinder(body, graphite, r * 0.94, r * 0.75, r * 0.27, -r * 0.1)
  cylinder(body, metal, r * 0.48, r * 0.64, r * 0.24, -r * 0.32)
  cylinder(body, graphite, r * 0.54, r * 0.54, r * 0.05, -r * 0.44)
  return body
}
