import * as THREE from 'three'
import { finKey, type Deflection } from '../physics/fins.ts'
import { routedFraction } from '../physics/routing.ts'
import { hingePercent, hingePosition, noseLength, noseProfile } from '../physics/outline.ts'
import { finCenter } from '../physics/inertia.ts'
import type { Config, Fins, Frame, Rocket } from '../types.ts'
import { addMesh, cylinder, paint } from './primitives.ts'
import { bodyPaint } from './paint.ts'

interface FinHinge {
  pivot: THREE.Group
  blade: THREE.Mesh
  marker: THREE.Mesh
  fin: Fins
  index: number
  percent?: number
  key: string
  angle: number
  offset: number
}
const controlSurfaces = new WeakMap<THREE.Group, FinHinge[]>()

// The hinge axis is local +X (out from the airframe). Use the same signed
// motion as the load calculations, including custom pairs and servo lag.
export function setDeflections(
  group: THREE.Group,
  config: Pick<Config, 'finIds' | 'control' | 'finLimit' | 'hingePercent' | 'finRouting'>,
  command: Deflection,
  { finFlow, finReference }: Pick<Frame, 'finFlow' | 'finReference'>,
  preview: boolean,
) {
  for (const hinge of controlSurfaces.get(group) ?? []) {
    const { pivot, blade, marker, fin: set, key } = hinge
    const percent = config.hingePercent && hingePercent(set, config.hingePercent)
    if (hinge.percent !== percent) {
      // Move the origin of rotation, cancelling the shift inside the pivot.
      // The neutral blade and root stay fixed, even while dragging the slider.
      blade.position.y = hingePosition(set, percent)
      pivot.position.y = -blade.position.y
      hinge.percent = percent
    }
    // Leave the mount on the body. Seeking to an earlier frame restores its blade.
    pivot.visible = !finFlow?.[key]?.detached
    const selected = config.control !== 'off' && config.finIds.includes(set.id)
    marker.visible = preview && selected && pivot.visible
    const deflection = selected
      ? config.finLimit * routedFraction(config, hinge, command, finReference)
      : 0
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
  const center = hingePosition(set)
  const shape = new THREE.Shape(set.points.map(([aft, outward]) => new THREE.Vector2(outward, -aft)))
  const skin = new THREE.ExtrudeGeometry(shape, {
    depth: thickness * 0.72,
    bevelThickness: thickness * 0.14,
    bevelSize: thickness * 0.24,
    bevelSegments: 1,
  })
  skin.translate(0, 0, -thickness * 0.36)
  const base = new THREE.BoxGeometry(radius * 0.12, chord * 0.86, thickness * 2)
  // Show the full radial line even where a swept outline narrows to a point.
  const span = Math.max(...set.points.map(([, outward]) => outward))
  const axisRadius = Math.max(thickness * 0.9, model.length * 0.003)
  const axis = set.freeform && new THREE.CylinderGeometry(axisRadius, axisRadius, span, 12)
  const red = set.freeform && new THREE.MeshBasicMaterial({ color: '#ff002b', toneMapped: false })
  const { offset } = finCenter(model, set)
  for (let i = 0; i < set.count; i++) {
    const mount = new THREE.Group()
    // Keep the model's real mounting angle, including zero on cruciform fins.
    const angle = set.rotation + (i * Math.PI * 2) / set.count
    mount.rotation.y = angle
    mount.position.y = model.length - set.offset
    body.add(mount)
    const pivot = new THREE.Group()
    mount.add(pivot)
    pivot.position.set(radius * 0.975, -center, 0)
    const blade = addMesh(pivot, skin, accent, 0, center)
    addMesh(mount, base, metal, radius, -center)
    if (axis && red) {
      const marker = addMesh(pivot, axis, red, span / 2)
      marker.name = 'Hinge axis'
      marker.rotation.z = -Math.PI / 2
      marker.visible = false
      hinges.push({
        pivot,
        blade,
        marker,
        fin: set,
        index: i + 1,
        key: finKey(set.id, i + 1),
        angle,
        offset,
      })
    }
  }
}

/** Local origin is the tail plane. Body extends up the Y axis, dimensions in m. */
export function createRocket(model: Rocket, livery: THREE.Texture = bodyPaint(model)) {
  const body = new THREE.Group()
  body.name = model.name
  const r = model.diameter / 2
  const nose = noseLength(model)
  const length = model.length - nose
  const accent = paint(model.color, 0.03, 0.35)
  const graphite = paint('#253143', 0.14)
  const metal = paint('#98a5b4', 0.42)
  const white = new THREE.MeshStandardMaterial({ map: livery, roughness: 0.5 })
  addMesh(body, new THREE.CylinderGeometry(r, r, length, 48, 1, false, -Math.PI), white, 0, length / 2)
  if (nose > 0)
    addMesh(
      body,
      new THREE.LatheGeometry(
        noseProfile(model).map(([radius, y]) => new THREE.Vector2(radius, y)),
        48,
      ),
      accent,
      0,
      length,
    )

  const hinges: FinHinge[] = []
  for (const set of model.fins) addFins(body, model, set, hinges, accent, graphite)
  controlSurfaces.set(body, hinges)

  cylinder(body, metal, r * 1.02, r * 1.02, r * 0.18, r * 0.12)
  cylinder(body, graphite, r * 0.94, r * 0.75, r * 0.27, -r * 0.1)
  cylinder(body, metal, r * 0.48, r * 0.64, r * 0.24, -r * 0.32)
  cylinder(body, graphite, r * 0.54, r * 0.54, r * 0.05, -r * 0.44)
  return body
}
