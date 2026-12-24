import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { addMesh, cylinder, paint } from './primitives.ts'

// The seam is halfway between labels. Cylinder U runs toward -Z at +X,
// opposite to increasing azimuth, when read from outside the bearing.
const seam = 15
function scaleTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 4096
  canvas.height = 128
  const c = canvas.getContext('2d')!
  c.fillStyle = '#122036'
  c.fillRect(0, 0, canvas.width, canvas.height)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  for (let i = 0; i < 144; i++) {
    const angle = (seam - 2.5 * i + 360) % 360
    const x = Math.round((i * canvas.width) / 144)
    const major = angle % 30 === 0
    const cardinal = angle % 90 === 0
    c.fillStyle = angle === 0 ? '#ff8539' : major ? '#ffffff' : '#bfcede'
    const w = major ? 8 : 4
    c.fillRect(x - w / 2, 3, w, major ? 39 : angle % 10 === 0 ? 29 : angle % 5 === 0 ? 20 : 11)
    if (!major) continue
    c.font = 'bold 65px Arial, sans-serif'
    const name = cardinal ? 'NESW'[angle / 90] + ' ' : ''
    c.fillText(name + angle + '°', x, 84)
  }
  const map = new T.CanvasTexture(canvas)
  map.wrapS = T.RepeatWrapping
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  return map
}

function azimuthPlate(rotating: T.Group, x: number) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 160
  const c = canvas.getContext('2d')!
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  const surface = new T.MeshBasicMaterial({ map })
  const display = addMesh(rotating, new T.PlaneGeometry(0.126, 0.039), surface, x, 0.07, 0.001)
  display.rotation.x = 0.18 - Math.PI / 2
  display.name = 'Azimuth readout'
  let last = ''
  return (degrees: number) => {
    const value = degrees.toFixed(0).padStart(3, '0') + '°'
    if (value === last) return
    last = value
    c.fillStyle = '#0a162a'
    c.fillRect(0, 0, canvas.width, canvas.height)
    c.textBaseline = 'middle'
    c.font = 'bold 90px Arial, sans-serif'
    c.fillStyle = '#ff893e'
    c.fillText('AZ', 24, 86)
    c.fillStyle = '#effaff'
    c.font = 'bold 120px Arial, sans-serif'
    c.fillText(value, 181, 86)
    map.needsUpdate = true
  }
}

// Bake small fasteners, feet and trim into one draw call per finish.
// The stationary dial and moving deck are batched separately.
function batch(group: T.Group) {
  const parts = new Map<T.Material, T.BufferGeometry[]>()
  group.updateMatrixWorld(true)
  group.traverse((mesh) => {
    if (!(mesh instanceof T.Mesh)) return
    const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()
    geometry.applyMatrix4(mesh.matrixWorld)
    if (!parts.has(mesh.material)) parts.set(mesh.material, [])
    parts.get(mesh.material)!.push(geometry)
  })
  group.clear()
  for (const [material, geometries] of parts) {
    addMesh(group, mergeGeometries(geometries), material)
  }
}

/** All dimensions are fractions of rocket length, with +X along the launch plane. */
export function createTurntable(bore: number) {
  const fixed = new T.Group(),
    rotating = new T.Group()
  fixed.name = 'Fixed azimuth scale'
  rotating.name = 'Azimuth turntable'
  const radius = Math.max(0.27, bore + 0.112)
  const deck = radius - 0.038
  const foot = radius + 0.116
  const navy = paint('#1b2b40', 0.26, 0.46)
  const silver = paint('#bbccda', 0.43, 0.36)
  const white = paint('#ebf0f5', 0.18)
  const orange = paint('#ff681e', 0.07)
  const rubber = paint('#101927')
  const leg = new T.Group()
  function arm(
    x: number,
    y: number,
    length: number,
    height: number,
    width: number,
    material: T.Material,
  ) {
    addMesh(leg, new RoundedBoxGeometry(length, height, width, 1, 0.004), material, x, y)
  }
  // A tapered clamp arm and an adjustable jack terminate each outrigger.
  arm(radius + 0.038, 0.022, 0.182, 0.022, 0.074, navy)
  arm(radius + 0.062, 0.035, 0.128, 0.023, 0.068, white)
  arm(radius + 0.087, 0.036, 0.023, 0.024, 0.069, orange)
  arm(radius + 0.045, 0.047, 0.041, 0.003, 0.014, navy)
  for (const z of [-0.022, 0.022]) {
    cylinder(leg, silver, 0.008, 0.008, 0.004, 0.048, 12).position.set(radius + 0.025, 0.048, z)
    cylinder(leg, navy, 0.004, 0.004, 0.003, 0.05, 6).position.set(radius + 0.025, 0.05, z)
  }
  const jack = new T.Group()
  jack.position.x = foot
  leg.add(jack)
  cylinder(jack, rubber, 0.04, 0.043, 0.012, 0.006)
  cylinder(jack, silver, 0.034, 0.04, 0.006, 0.015)
  cylinder(jack, navy, 0.027, 0.031, 0.035, 0.0345, 8)
  cylinder(jack, silver, 0.024, 0.024, 0.005, 0.054)
  cylinder(jack, orange, 0.019, 0.019, 0.01, 0.061, 6)
  cylinder(jack, navy, 0.01, 0.01, 0.006, 0.067, 6)
  for (let i = 0; i < 4; i++) {
    const support = leg.clone()
    support.rotation.y = Math.PI * (0.25 + 0.5 * i)
    fixed.add(support)
  }

  // Conical scale is legible both from overhead and near ground level.
  cylinder(fixed, navy, radius - 0.002, radius - 0.019, 0.013, 0.0125, 96)
  cylinder(fixed, silver, radius + 0.002, radius - 0.002, 0.005, 0.017, 96)
  cylinder(fixed, navy, radius - 0.034, radius - 0.034, 0.036, 0.037, 96)
  cylinder(fixed, silver, radius - 0.033, radius - 0.031, 0.004, 0.054, 96)
  cylinder(rotating, rubber, deck + 0.003, deck + 0.003, 0.005, 0.056, 96)
  cylinder(rotating, navy, deck - 0.002, deck, 0.004, 0.06, 96)
  cylinder(rotating, silver, deck - 0.023, deck - 0.019, 0.002, 0.063, 96)
  cylinder(rotating, navy, deck - 0.027, deck - 0.027, 0.002, 0.065, 96)
  for (let i = 0; i < 16; i++) {
    const a = ((i + 0.5) * Math.PI) / 8
    const bolt = cylinder(rotating, silver, 0.0055, 0.006, 0.005, 0.064, 6)
    bolt.position.x = (deck - 0.011) * Math.cos(a)
    bolt.position.z = (deck - 0.011) * Math.sin(a)
  }
  const plateX = radius - 0.147
  addMesh(
    rotating,
    new RoundedBoxGeometry(0.137, 0.009, 0.049, 2, 0.004),
    silver,
    plateX,
    0.065,
  ).rotation.x = 0.18
  batch(fixed)
  batch(rotating)

  const face = new T.CylinderGeometry(
    radius - 0.034,
    radius,
    0.036,
    160,
    1,
    true,
    T.MathUtils.degToRad(90 - seam),
  )
  const scale = typeof document === 'undefined' ? navy : new T.MeshBasicMaterial({ map: scaleTexture() })
  addMesh(fixed, face, scale, 0, 0.037).name = 'Azimuth graduations'
  const arrow = new T.Shape()
  arrow.moveTo(-0.051, -0.027)
  arrow.lineTo(0, 0)
  arrow.lineTo(-0.051, 0.027)
  arrow.closePath()
  const tip = addMesh(
    rotating,
    new T.ExtrudeGeometry(arrow, { depth: 0.006, bevelEnabled: false }),
    orange,
    radius - 0.026,
    0.066,
  )
  tip.rotation.x = -Math.PI / 2
  tip.name = 'Azimuth index'

  const display = typeof document === 'undefined' ? undefined : azimuthPlate(rotating, plateX)
  function setAzimuth(azimuth: number) {
    // The launcher parent already rotates by 90° - azimuth. Cancel only
    // the azimuth so +X on the stationary dial always points to world north.
    const degrees = azimuth === 360 ? 360 : ((azimuth % 360) + 360) % 360
    fixed.rotation.y = T.MathUtils.degToRad(degrees)
    display?.(degrees)
  }
  setAzimuth(0)
  return { fixed, rotating, setAzimuth, radius }
}
