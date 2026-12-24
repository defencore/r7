import * as T from 'three'
import type { Rocket } from '../types'
import { addMesh, cylinder, paint } from './primitives'

export function createChute(diameter: number, drogue: boolean) {
  const group = new T.Group()
  const vivid = paint(drogue ? '#2673bf' : '#ff5719')
  const white = paint('#fff8ed')
  vivid.side = white.side = T.DoubleSide
  const r = diameter / 2
  const cord = new T.LineBasicMaterial({ color: '#424559' })
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6
    const gore = new T.SphereGeometry(r, 8, 16, a, Math.PI / 6, 0.07, Math.PI / 2 - 0.07)
    addMesh(group, gore, i % 2 ? vivid : white, 0, diameter).scale.y = 0.82
    const line = new T.BufferGeometry().setFromPoints([
      new T.Vector3(),
      new T.Vector3(-r * Math.cos(a), diameter, r * Math.sin(a)),
    ])
    group.add(new T.Line(line, cord))
  }
  return group
}
export function createExhaust(model: Rocket) {
  const group = new T.Group()
  const size = model.diameter
  const glow = (color: string, opacity: number) =>
    new T.MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false })
  cylinder(group, glow('#ff5415', 0.5), size * 0.33, 0.001, size * 5, -size * 2.5)
  cylinder(group, glow('#ffb121', 0.82), size * 0.25, 0.001, size * 4, -size * 2)
  cylinder(group, glow('#fffad8', 1), size * 0.18, 0.0001, size * 3, -size * 1.5)
  group.position.y = -size * 0.2
  return {
    group,
    update(t: number, ratio: number) {
      group.scale.y = Math.sqrt(ratio) * (1.4 + 0.28 * Math.sin(112 * t))
      group.rotation.z = Math.sin(t * 200) * 0.02
    },
  }
}
