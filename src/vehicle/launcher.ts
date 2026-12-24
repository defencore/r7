import * as T from 'three'
import type { Config, Rocket } from '../types.ts'
import { launchClearance, platformHeight } from '../physics/platform.ts'
import { box, paint, addMesh } from './primitives.ts'
import { createTurntable } from './turntable.ts'
import { createTrunnions } from './trunnion.ts'

export { platformHeight }

// The mesh's livery rotation puts the fin roots in the same local XZ plane
// as this pivot. Pick a gap across *all* sets, including staggered canards.
function finAngles(model: Rocket) {
  const turn = Math.PI * 2
  return model.fins
    .flatMap((set) =>
      Array.from({ length: set.count }, (_, i) => {
        const angle = set.rotation + (turn * i) / set.count
        return ((angle % turn) + turn) % turn
      }),
    )
    .sort((a, b) => a - b)
}

function jawGap(roots: number[], preferred: number) {
  const turn = Math.PI * 2
  let angle = preferred,
    half = Math.PI / 2,
    score = -Infinity
  for (const [i, a] of roots.entries()) {
    const gap = ((roots[i + 1] ?? roots[0] + turn) - a) / 2
    const weight = gap + 0.08 * Math.cos(a + gap - preferred)
    if (weight > score) {
      score = weight
      angle = a + gap
      half = Math.min(gap, Math.PI / 2)
    }
  }
  return { angle, half }
}

export function createLauncher(model: Rocket, type: Config['launcher'], guideLength: number) {
  const group = new T.Group(),
    pivot = new T.Group()
  const height = platformHeight(model, type)
  group.add(pivot)
  pivot.position.y = height
  if (type === 'air') return { group, pivot, height, mount: null }

  const l = model.length
  const r = model.diameter / (2 * l)
  const bore = launchClearance(model) / l
  const h = height / l
  const length = guideLength / l
  const base = new T.Group(),
    cradle = new T.Group()
  base.name = 'Ground mount'
  cradle.name = 'Tilting cradle'
  base.scale.setScalar(l)
  cradle.scale.setScalar(l)
  group.add(base)
  pivot.add(cradle)
  const dark = paint('#1e2d42', 0.32)
  const metal = paint('#97a8b9', 0.42)
  const white = paint('#edf1f5', 0.18)
  const accent = paint('#ff661f', 0.08)

  const table = createTurntable(bore)
  const trunnions = createTrunnions(bore, h)
  base.add(table.fixed, table.rotating, trunnions.group)

  // A hollow annular section has end faces on the rim only. A capped
  // cylinder would put a solid disk straight through the vehicle.
  function rim(y: number, width: number, outer: number, material: T.Material) {
    const lo = y - width / 2,
      hi = y + width / 2
    const inner = material === dark ? bore : outer - 0.002
    const profile = [
      [inner, lo],
      [outer, lo],
      [outer, hi],
      [inner, hi],
      [inner, lo],
    ]
    addMesh(
      cradle,
      new T.LatheGeometry(
        profile.map(([x, y]) => new T.Vector2(x, y)),
        80,
      ),
      material,
    )
  }
  rim(0, 0.036, bore + 0.02, dark)
  rim(-0.012, 0.007, bore + 0.021, metal)
  rim(0.012, 0.006, bore + 0.021, accent)
  // The tail clamps may rotate to clear the fins, but the rail must not.
  const roots = finAngles(model)
  function jaw({ angle, half }: ReturnType<typeof jawGap>) {
    const support = new T.Group()
    support.rotation.y = angle
    cradle.add(support)
    const inner = Math.max(1.025 * r, (0.007 + 0.12 * r) / Math.sin(half))
    if (inner < bore) box(support, metal, bore - inner, 0.012, 0.011, (inner + bore) / 2)
  }
  const first = jawGap(roots, Math.PI * 0.75)
  const opposite = jawGap(roots, first.angle + Math.PI)
  jaw(first)
  if (Math.cos(opposite.angle - first.angle) < 0) jaw(opposite)

  if (type === 'rail') {
    // Local +Y is the launch axis. Local +X points down in the plane of
    // elevation for every azimuth, even when the guide is horizontal.
    const rail = new T.Group()
    rail.name = 'Launch rail'
    cradle.add(rail)
    // Clear the full fin sweep. Use a central shoe in the gap, or fork
    // it around a downward fin without moving the rail off center.
    const lower = roots.filter((a) => Math.cos(a) > 0).map((a) => -Math.sin(a))
    const clearance = 0.12 * r + 0.001
    const legWidth = Math.min(0.01, 0.26 * r)
    const free = (z: number) =>
      lower.every((sine) => {
        const root = r * sine
        const tip = bore * sine
        const margin = clearance + legWidth / 2
        return z < Math.min(root, tip) - margin || z > Math.max(root, tip) + margin
      })
    const central = free(0)
    const sides = [-1, 1].map((sign) => sign * 0.55 * r).filter(free)
    const legs = central ? [0] : sides
    const nearest = Math.min(1, ...lower.map(Math.abs))
    const offset = central
      ? Math.min(bore + 0.018, Math.max(r + 0.033, 0.016 + (0.017 + clearance) / nearest))
      : bore + 0.018
    rail.position.x = offset
    if (offset < bore) box(cradle, metal, bore - offset, 0.022, 0.011, (offset + bore) / 2)
    // The runners meet the core edge to edge at the foot, and finish
    // inside the cap so only the cap's end face is exposed at the tip.
    const cap = Math.min(0.018, length / 4)
    const shaft = length - cap / 2
    box(rail, dark, 0.023, shaft, 0.014, 0, shaft / 2)
    for (const sign of [-1, 1]) box(rail, white, 0.027, shaft, 0.006, 0, shaft / 2, sign * 0.01)
    box(rail, metal, 0.002, shaft, 0.014, 0.0125, shaft / 2)
    for (const y of [0.07, 0.49]) {
      if (y > length - 0.03) continue
      for (const z of legs) {
        const inside = Math.max(0, Math.abs(z) - legWidth / 2)
        const contact = Math.sqrt((r * 1.01) ** 2 - inside ** 2)
        box(cradle, metal, offset - contact, 0.016, legWidth, (offset + contact) / 2, y, z)
      }
      if (!central) box(rail, dark, 0.016, 0.023, 1.1 * r + legWidth, 0, y)
      box(rail, dark, 0.03, 0.024, 0.032, 0, y)
      box(rail, metal, 0.032, 0.009, 0.033, 0, y)
    }
    box(rail, dark, 0.029, cap, 0.031, 0, length - cap / 2)
    box(rail, accent, 0.03, cap / 2, 0.032, 0, length - cap)
  } else if (type === 'tube') {
    const glass = paint('#92bbce', 0.12, 0.23)
    glass.transparent = true
    glass.opacity = 0.21
    glass.side = T.DoubleSide
    glass.depthWrite = false
    const tube = addMesh(
      cradle,
      new T.CylinderGeometry(bore, bore, length, 80, 1, true),
      glass,
      0,
      length / 2,
    )
    tube.name = 'Open launch tube'
    const band = Math.min(length * 0.035, 0.022)
    for (const y of [0.18 * length, 0.8 * length, length - band / 2]) {
      rim(y, band, bore + 0.009, dark)
      rim(y, band * 0.53, bore + 0.01, y > 0.9 * length ? accent : white)
    }
    // Slender longitudinal stiffeners on the back emphasize the clear wall.
    for (const a of [Math.PI * 0.32, Math.PI * 0.69]) {
      const rib = new T.Group()
      rib.rotation.y = a
      cradle.add(rib)
      box(rib, metal, 0.006, length, 0.008, bore + 0.003, length / 2)
    }
  }
  const mount = { base, radius: table.radius, dialZ: trunnions.dialZ, h }
  function setAngles(elevation: number, azimuth: number) {
    group.rotation.y = T.MathUtils.degToRad(90 - azimuth)
    pivot.rotation.z = T.MathUtils.degToRad(elevation - 90)
    table.setAzimuth(azimuth)
    trunnions.setElevation(elevation)
  }
  setAngles(90, 90)
  return { group, pivot, height, mount, setAngles }
}
