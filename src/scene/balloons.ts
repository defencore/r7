import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { balloonProfile as profile, type Contact } from '../flight/contacts.ts'
import { targetPosition, type Target } from '../flight/models.ts'

// Dimensions are in world meters. The target position is halfway between the
// basket floor and crown. Keep this scale independent of camera and rocket zoom.
const panels = 12
const slices = 6

function envelope(accent: T.Color) {
  const cream = new T.Color('#fff3cc')
  const positions: number[] = []
  const colors: number[] = []
  const faces: number[] = []
  // Each gore has a slight bulge and a darker stitched edge. Separate
  // vertices on opposite sides of the seam preserve the stripe colors.
  for (let panel = 0; panel < panels; panel++) {
    for (let row = 0; row < profile.length; row++) {
      const [radius, height] = profile[row]
      const color = panel % 2 && row > 1 && row < profile.length - 2 ? cream : accent
      for (let j = 0; j <= slices; j++) {
        const angle = ((panel + j / slices) * 2 * Math.PI) / panels
        const bulge = Math.sin((Math.PI * j) / slices)
        const r = radius * (1 + 0.024 * bulge)
        const shade = (0.81 + 0.19 * bulge) * (row === 0 ? 0.38 : 1)
        const i = positions.length / 3
        positions.push(r * Math.sin(angle), height, r * Math.cos(angle))
        colors.push(color.r * shade, color.g * shade, color.b * shade)
        if (row && j) {
          const prev = i - slices - 1
          faces.push(prev - 1, prev, i - 1)
          if (row < profile.length - 1) faces.push(prev, i, i - 1)
        }
      }
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.setIndex(faces)
  geometry.computeVertexNormals()
  return geometry
}

function balloonGeometry(color: string) {
  const parts = [envelope(new T.Color(color))]
  function add(geometry: T.BufferGeometry, paint: string) {
    geometry.deleteAttribute('uv')
    const tint = new T.Color(paint)
    const count = geometry.getAttribute('position').count
    const colors = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) tint.toArray(colors, 3 * i)
    geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
    parts.push(geometry)
  }
  // Tapered wicker basket with a reinforced rim and floor.
  add(new T.CylinderGeometry(1.08, 0.92, 1.26, 8).translate(0, -9.34, 0), '#bf7836')
  add(new T.CylinderGeometry(1.14, 1.14, 0.19, 8).translate(0, -8.72, 0), '#6c391e')
  add(new T.CylinderGeometry(0.96, 0.96, 0.12, 8).translate(0, -9.94, 0), '#75401f')
  add(new T.CylinderGeometry(0.48, 0.34, 0.37, 10).translate(0, -7.32, 0), '#4c4741')
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4
    const direction = new T.Vector3(Math.sin(angle), 0, Math.cos(angle))
    const bottom = direction.clone().multiplyScalar(0.94).setY(-8.7)
    const top = direction.clone().multiplyScalar(1.29).setY(-6)
    const axis = top.clone().sub(bottom)
    const cord = new T.CylinderGeometry(0.035, 0.035, axis.length(), 5)
    cord.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), axis.normalize()))
    const center = top.add(bottom).multiplyScalar(0.5)
    add(cord.translate(center.x, center.y, center.z), '#483733')
  }
  // One opaque draw call per balloon, sharing geometry for repeated colors.
  const merged = mergeGeometries(parts)
  for (const part of parts) part.dispose()
  return merged
}

const popDuration = 1.25

// One batch of tumbling paper scraps and a brief, depth-tested ring. Everything
// depends on elapsed simulation time so reverse seeks reproduce the same burst.
function createPop(target: Target) {
  const group = new T.Group()
  group.name = 'Balloon pop ' + target.id
  const ring = new T.Mesh(
    new T.RingGeometry(0.947, 1, 64),
    new T.MeshBasicMaterial({ color: '#fff7ca', transparent: true, depthWrite: false }),
  )
  ring.onBeforeRender = (_, __, camera) => {
    camera.getWorldQuaternion(ring.quaternion)
    ring.updateMatrixWorld()
  }
  const paper = new T.InstancedMesh(
    new T.PlaneGeometry(0.62, 1.28),
    new T.MeshBasicMaterial({ side: T.DoubleSide }),
    108,
  )
  paper.instanceMatrix.setUsage(T.DynamicDrawUsage)
  paper.boundingSphere = new T.Sphere(new T.Vector3(), 30)
  // The scene's generic disposer releases geometries and materials.
  paper.geometry.addEventListener('dispose', () => paper.dispose())
  group.add(ring, paper)

  const palette = [target.color, '#ffcf38', '#fffaf0', target.color, '#11c2a4', '#3856c2']
  const pieces = Array.from({ length: paper.count }, (_, i) => {
    paper.setColorAt(i, new T.Color(palette[i % palette.length]))
    const phase = i * 2.399963 // Golden angle distributes the scraps around the envelope.
    const y = (2 * (i + 0.5)) / paper.count - 1
    const radius = Math.sqrt(1 - y * y)
    const direction = new T.Vector3(radius * Math.cos(phase), y, radius * Math.sin(phase))
    return { direction, phase, travel: 10 + 5 * Math.sin(i * 13), spin: 8 + 5 * Math.cos(i * 5) }
  })
  const scrap = new T.Object3D()
  function animate(age: number) {
    const pulse = Math.min(1, age / 0.45)
    ring.visible = pulse < 1
    ring.scale.setScalar(6 + 12 * pulse * (2 - pulse))
    ring.material.opacity = 0.93 * (1 - pulse)
    const expansion = 1 - Math.exp(-3.6 * age)
    const size = 1 - T.MathUtils.smoothstep(age, 0.45, popDuration)
    pieces.forEach(({ direction, phase, travel, spin }, i) => {
      scrap.position.copy(direction).multiplyScalar(4 + travel * expansion)
      scrap.position.y += 2 + 3 * age - 5 * age * age
      scrap.rotation.set(phase + spin * age, phase * 3 - age * 7, age * spin)
      scrap.scale.setScalar(size * (1 + 0.3 * Math.sin(phase)))
      scrap.updateMatrix()
      paper.setMatrixAt(i, scrap.matrix)
    })
    paper.instanceMatrix.needsUpdate = true
  }
  return { group, animate }
}

export function createBalloons(targets: Target[]) {
  const group = new T.Group()
  const shapes = new Map<string, T.BufferGeometry>()
  const fabric = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    side: T.DoubleSide,
    depthTest: true,
    depthWrite: true,
    transparent: false,
  })
  const balloons = targets.map((target) => {
    let shape = shapes.get(target.color)
    if (!shape) {
      shape = balloonGeometry(target.color)
      shapes.set(target.color, shape)
    }
    const mesh = new T.Mesh(shape, fabric)
    mesh.name = 'Balloon ' + target.id
    group.add(mesh)
    return { target, mesh }
  })

  const pops = new Map<string, ReturnType<typeof createPop>>()
  function update(time: number, contacts?: ReadonlyMap<string, Contact>) {
    for (const { target, mesh } of balloons) {
      const contact = contacts?.get(target.id)
      const age = time - (contact?.time ?? Infinity)
      mesh.visible = age < 0
      if (mesh.visible) mesh.position.copy(targetPosition(target, time))
      let pop = pops.get(target.id)
      if (!contact || age < 0 || age >= popDuration) {
        if (pop) pop.group.visible = false
        continue
      }
      if (!pop) {
        pop = createPop(target)
        pops.set(target.id, pop)
        group.add(pop.group)
      }
      pop.group.visible = true
      pop.group.position.copy(targetPosition(target, contact.time))
      pop.animate(age)
    }
  }
  update(0)
  return { group, update }
}
