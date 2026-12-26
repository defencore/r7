import * as T from 'three'
import type { Frame, Rocket } from '../types.ts'
import { centerColors, type CenterMark } from './centers.ts'
import { vec, type CameraRig } from './camera.ts'
import type { LabelLayout } from './targetLabels.ts'

// The rocket mesh runs from the tail at y=0 to the nose at y=length.
// Both rings are children of that mesh, so zoom, banking and replay use
// the same transform as the body. Reuse their geometry between frames.
export function createCenterRings(body: T.Group, rocket: Rocket) {
  const radius = rocket.diameter / 2
  const tube = Math.max(radius * 0.17, rocket.length * 0.005)
  const shape = new T.TorusGeometry(radius + tube, tube, 10, 64)
  shape.rotateX(Math.PI / 2)
  function ring(label: CenterMark['label']) {
    const material = new T.MeshBasicMaterial({
      color: centerColors[label],
      toneMapped: false,
      fog: false,
    })
    const mesh = new T.Mesh(shape, material)
    mesh.name = label
    mesh.visible = false
    body.add(mesh)
    return mesh
  }
  const rings = { CG: ring('CG'), CP: ring('CP') }
  return (marks: CenterMark[]) => {
    rings.CG.visible = rings.CP.visible = false
    const overlap = marks.length === 2 && Math.abs(marks[0].fromNose - marks[1].fromNose) < 2 * tube
    for (const { label, fromNose } of marks) {
      const mesh = rings[label]
      mesh.visible = true
      mesh.position.y = rocket.length - fromNose
      // Keep both colors visible if their positions coincide. Never offset
      // either ring along the axis just to make room.
      const outer = overlap && label === 'CP' ? 1 + (2.5 * tube) / radius : 1
      mesh.scale.set(outer, 1, outer)
    }
  }
}

// Short identifiers beside the two colored rings for close external views.
export function drawCenterLabels(
  ctx: CanvasRenderingContext2D,
  rig: CameraRig,
  layout: LabelLayout,
  rocket: Rocket,
  frame: Frame,
  marks: CenterMark[],
) {
  if (!marks.length) return
  const along = (fromNose: number) =>
    vec(frame.position).addScaledVector(vec(frame.direction), (rocket.length - fromNose) * rig.scale)
  const tail = rig.project(frame.position)
  const nose = rig.project(along(0))
  const length = Math.hypot(nose.x - tail.x, nose.y - tail.y)
  if (!tail.visible || !nose.visible || length < 110) return
  const dx = (nose.y - tail.y) / length
  const dy = (tail.x - nose.x) / length
  const radial = vec({ x: 1, y: 0, z: 0 }).applyQuaternion(rig.camera.quaternion)
  ctx.save()
  ctx.font = '800 11px "DM Sans Variable", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineCap = 'round'
  for (const { label, fromNose } of marks) {
    const point = along(fromNose)
    const p = rig.project(point)
    const edge = rig.project(point.addScaledVector(radial, rocket.diameter * 0.59 * rig.scale))
    const radius = Math.abs(edge.x - p.x)
    for (const sign of [1, -1]) {
      const x = p.x + sign * dx * (radius + 35)
      const y = p.y + sign * dy * (radius + 35)
      if (!layout.place({ x, y, rx: 15, ry: 10 })) continue
      ctx.beginPath()
      ctx.moveTo(p.x + sign * dx * radius, p.y + sign * dy * radius)
      ctx.lineTo(x, y)
      ctx.strokeStyle = '#ffffffdc'
      ctx.lineWidth = 3.5
      ctx.stroke()
      ctx.strokeStyle = centerColors[label]
      ctx.lineWidth = 1.7
      ctx.stroke()
      ctx.beginPath()
      ctx.roundRect(x - 14, y - 9, 28, 18, 5)
      ctx.fillStyle = '#10243d'
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = '#fff'
      ctx.fillText(label, x, y + 0.5)
      break
    }
  }
  ctx.restore()
}
