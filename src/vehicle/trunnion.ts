import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { addMesh } from './primitives.ts'

const navy = '#17283e'
const steel = '#8196ad'
const silver = '#c6d3df'
const white = '#f3f7fb'
const orange = '#ff5918'

// Viewed from the far side the scale runs the other way. Mirror the tick
// positions, keeping all the lettering upright on both instruments.
function scaleFace(side: number) {
  const material = new T.MeshBasicMaterial({ color: white })
  if (typeof document === 'undefined') return { material }
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 512
  const ctx = canvas.getContext('2d')!
  ctx.translate(256, 256)
  ctx.fillStyle = white
  ctx.fillRect(-256, -256, 512, 512)
  ctx.fillStyle = navy
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold 44px Arial, sans-serif'
  for (let degrees = 0; degrees <= 90; degrees += 5) {
    const angle = T.MathUtils.degToRad(degrees)
    const x = side * Math.cos(angle)
    const y = -Math.sin(angle)
    const major = degrees % 15 === 0
    const inner = major ? 142 : 158
    ctx.strokeStyle = navy
    ctx.lineWidth = major ? 9 : 5
    ctx.beginPath()
    ctx.moveTo(x * inner, y * inner)
    ctx.lineTo(x * 178, y * 178)
    ctx.stroke()
    if (degrees % 30 === 0) ctx.fillText(String(degrees), x * 216, y * 216)
  }
  ctx.font = 'italic 900 70px Arial, sans-serif'
  ctx.fillText('R7', -side * 112, -100)
  ctx.fillStyle = orange
  ctx.fillRect(-side * 112 - 43, -63, 86, 10)
  ctx.fillStyle = navy
  ctx.beginPath()
  ctx.roundRect(-165, 64, 330, 104, 18)
  ctx.fill()
  ctx.fillStyle = '#ff9b61'
  ctx.font = 'bold 48px Arial, sans-serif'
  ctx.fillText('EL', -107, 120)
  ctx.font = 'bold 78px Arial, sans-serif'
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 4
  material.color.set('#ffffff')
  material.map = texture
  function display(text: string) {
    ctx.fillStyle = navy
    ctx.fillRect(-62, 69, 211, 94)
    ctx.fillStyle = white
    ctx.fillText(text, 44, 121, 202)
    texture.needsUpdate = true
  }
  return { material, display }
}

// All dimensions are fractions of the rocket length. The two short shafts
// terminate at the cradle rim, leaving the entire bore open as the fins pass.
export function createTrunnions(bore: number, h: number) {
  const group = new T.Group()
  group.name = 'Elevation trunnions'
  const parts: T.BufferGeometry[] = []
  const instruments: { needle: T.Mesh; display?: (text: string) => void }[] = []
  function metal(shape: T.BufferGeometry, color: string, x: number, y: number, z: number) {
    const tint = new T.Color(color)
    const count = shape.getAttribute('position').count
    const colors = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) tint.toArray(colors, i * 3)
    shape.setAttribute('color', new T.BufferAttribute(colors, 3))
    parts.push(shape.translate(x, y, z))
  }

  const dialZ = bore + 0.097
  const face = new T.CircleGeometry(0.102, 72)
  const pointer = new T.Shape()
  pointer.moveTo(-0.018, -0.006)
  pointer.lineTo(0.045, -0.004)
  pointer.lineTo(0.045, -0.009)
  pointer.lineTo(0.069, 0)
  pointer.lineTo(0.045, 0.009)
  pointer.lineTo(0.045, 0.004)
  pointer.lineTo(-0.018, 0.006)
  pointer.closePath()
  const arrow = new T.ExtrudeGeometry(pointer, { depth: 0.003, bevelEnabled: false })
  arrow.translate(0, 0, -0.0015)
  const enamel = new T.MeshBasicMaterial({ color: orange })
  for (const side of [-1, 1]) {
    const z = (offset: number) => side * (bore + offset)
    // A tapered cheek with two sloping stiffeners and a bolted mounting shoe.
    metal(new T.BoxGeometry(0.246, 0.022, 0.05), navy, 0, 0.076, z(0.052))
    metal(new T.BoxGeometry(0.24, 0.005, 0.051), silver, 0, 0.088, z(0.052))
    const cheek = new T.BoxGeometry(0.204, h - 0.09, 0.034)
    const vertices = cheek.getAttribute('position')
    for (let i = 0; i < vertices.count; i++) {
      if (vertices.getY(i) > 0) vertices.setX(i, vertices.getX(i) * 0.54)
    }
    cheek.computeVertexNormals()
    metal(cheek, white, 0, (h + 0.09) / 2, z(0.052))
    metal(new T.BoxGeometry(0.034, h - 0.09, 0.036), orange, 0, (h + 0.09) / 2, z(0.052))
    for (const sign of [-1, 1]) {
      const rise = h - 0.108
      const rib = new T.BoxGeometry(0.014, Math.hypot(rise, 0.044), 0.042)
      rib.rotateZ(sign * Math.atan2(0.044, rise))
      metal(rib, steel, sign * 0.068, 0.09 + rise / 2, z(0.052))
      metal(new T.CylinderGeometry(0.009, 0.009, 0.009, 6), steel, sign * 0.111, 0.095, z(0.052))
    }
    function disk(radius: number, depth: number, offset: number, color: string, segments = 64) {
      const cylinder = new T.CylinderGeometry(radius, radius, depth, segments)
      metal(cylinder.rotateX(Math.PI / 2), color, 0, h, z(offset))
    }
    disk(0.032, 0.023, 0.03, steel, 32)
    disk(0.056, 0.04, 0.055, navy)
    disk(0.119, 0.018, 0.079, navy)
    disk(0.115, 0.007, 0.091, silver)
    disk(0.105, 0.003, 0.095, navy)
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4
      const bolt = new T.CylinderGeometry(0.0037, 0.0037, 0.003, 6).rotateX(Math.PI / 2)
      metal(bolt, navy, 0.11 * Math.cos(a), h + 0.11 * Math.sin(a), z(0.095))
    }
    const { material, display } = scaleFace(side)
    const dial = addMesh(group, face, material, 0, h, side * dialZ)
    dial.name = 'Elevation dial'
    if (side < 0) dial.rotation.y = Math.PI
    const needle = addMesh(group, arrow, enamel, 0, h, z(0.1))
    needle.name = 'Elevation needle'
    instruments.push({ needle, display })
    disk(0.014, 0.009, 0.101, navy, 32)
    disk(0.009, 0.006, 0.107, silver, 6)
    disk(0.004, 0.003, 0.1105, navy, 6)
  }
  // Keep the pillars, bearings, bezels and fasteners in one static draw call.
  const structure = mergeGeometries(parts)
  for (const part of parts) part.dispose()
  addMesh(
    group,
    structure,
    new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.28, roughness: 0.4 }),
  )

  let previous = ''
  function setElevation(elevation: number) {
    const angle = T.MathUtils.degToRad(elevation)
    const text = +elevation.toFixed(1) + '°'
    for (const { needle, display } of instruments) {
      needle.rotation.z = angle
      if (previous !== text) display?.(text)
    }
    previous = text
  }
  setElevation(0)
  return { group, setElevation, dialZ }
}
