import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { bearing } from '../physics/vector.ts'
import { disposeObject } from './primitives.ts'
import { createTurntable } from './turntable.ts'

test('azimuth graduations stay on geographic bearings as the index turns with the launcher', () => {
  const parent = new T.Group()
  const { fixed, rotating, setAzimuth } = createTurntable(0.154)
  parent.add(fixed, rotating)
  const tip = rotating.getObjectByName('Azimuth index')
  const dial = fixed.getObjectByName('Azimuth graduations')
  assert.ok(tip && dial instanceof T.Mesh)
  const { position, uv } = dial.geometry.attributes
  for (const azimuth of [0, 32.5, 90, 180, 267, 359, 360, -90]) {
    parent.rotation.y = T.MathUtils.degToRad(90 - azimuth)
    setAzimuth(azimuth)
    parent.updateMatrixWorld(true)
    const aim = tip.getWorldPosition(new T.Vector3()).setY(0).normalize()
    assert.ok(aim.distanceTo(bearing(azimuth)) < 1e-8)
    // Check the actual wrapped scale, including both sides of the texture seam.
    for (let i = 0; i < position.count; i++) {
      const radial = new T.Vector3().fromBufferAttribute(position, i).applyMatrix4(dial.matrixWorld)
      const label = 15 - 360 * uv.getX(i)
      assert.ok(radial.setY(0).normalize().distanceTo(bearing(label)) < 1e-6)
    }
  }
  disposeObject(parent)
})

test('turntable rests at grade and stays below the horizontal guide', () => {
  for (const bore of [0.05, 0.15, 0.235]) {
    const { fixed, rotating, radius } = createTurntable(bore)
    const base = new T.Group().add(fixed, rotating)
    const bounds = new T.Box3().setFromObject(base, true)
    assert.ok(Math.abs(bounds.min.y) < 1e-8)
    assert.ok(bounds.max.y <= 0.074)
    assert.ok(radius >= bore + 0.112)
    disposeObject(base)
  }
})
