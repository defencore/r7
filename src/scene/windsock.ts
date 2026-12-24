import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { bearing } from '../physics/vector.ts'
import type { Config } from '../types.ts'

const orange = new T.Color('#fc5218')
const white = new T.Color('#fffaf1')
const metal = new T.Color('#465467')
const mast = 3.3
const mouth = 0.35

export function createWindsock(config: Config) {
  const group = new T.Group()
  group.name = 'Windsock'
  group.position.copy(bearing(3.75)).multiplyScalar(20.5)
  // The tube extends along local +X. Map it to the wind's travel bearing.
  group.rotation.y = T.MathUtils.degToRad(90 - config.windAzimuth)

  // Batch the pole, suspension and open fabric into a single draw call.
  const parts: T.BufferGeometry[] = []
  function add(shape: T.BufferGeometry, color: T.Color) {
    const count = shape.getAttribute('position').count
    const colors = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) color.toArray(colors, i * 3)
    shape.setAttribute('color', new T.BufferAttribute(colors, 3))
    parts.push(shape)
  }
  add(new T.CylinderGeometry(0.042, 0.058, mast, 10).translate(0, mast / 2, 0), metal)
  add(new T.CylinderGeometry(0.12, 0.21, 0.18, 10).translate(0, 0.09, 0), metal)
  add(new T.CylinderGeometry(0.065, 0.065, 0.22, 10).translate(0, 0.29, 0), orange)
  add(new T.SphereGeometry(0.078, 10, 6).translate(0, mast, 0), orange)

  // Bend a constant length of fabric along a circular arc. The outlet
  // hangs nearly straight down in calm air and lifts as the wind builds.
  const slack = Math.exp(-0.36 * config.windSpeed)
  const start = 1.12 * slack ** 3
  const bend = 0.02 + 1.54 * slack - start
  const radius = 2.15 / bend
  const center = new T.Vector3(0.44, mast, 0)
  const hoop = new T.TorusGeometry(mouth, 0.016, 6, 20)
  hoop
    .rotateY(Math.PI / 2)
    .rotateZ(-start)
    .translate(center.x, center.y, 0)
  add(hoop, metal)
  for (const sign of [-1, 1]) {
    const endpoint = new T.Vector3(sign * mouth * Math.sin(start), sign * mouth * Math.cos(start), 0)
    endpoint.x += center.x
    const line = new T.CylinderGeometry(0.01, 0.01, endpoint.length(), 5)
    line.rotateZ(Math.atan2(-endpoint.x, endpoint.y)).translate(endpoint.x / 2, mast + endpoint.y / 2, 0)
    add(line, metal)
  }
  const width = (t: number) => mouth - 0.22 * t
  for (let band = 0; band < 5; band++) {
    const tube = new T.CylinderGeometry(width(band / 5), width((band + 1) / 5), 1, 20, 4, true)
    const points = tube.getAttribute('position')
    for (let i = 0; i < points.count; i++) {
      const t = (band + 0.5 - points.getY(i)) / 5
      const angle = start + bend * t
      const x = center.x + radius * (Math.sin(angle) - Math.sin(start))
      const y = center.y + radius * (Math.cos(angle) - Math.cos(start))
      const offset = points.getX(i)
      points.setXY(i, x + offset * Math.sin(angle), y + offset * Math.cos(angle))
    }
    tube.computeVertexNormals()
    add(tube, band % 2 ? white : orange)
  }
  const geometry = mergeGeometries(parts)
  for (const part of parts) part.dispose()
  const fabric = new T.MeshStandardMaterial({ side: T.DoubleSide, vertexColors: true, roughness: 0.88 })
  group.add(new T.Mesh(geometry, fabric))
  return group
}
