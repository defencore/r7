import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { rockets } from '../data/examples.ts'
import { launchClearance } from '../physics/platform.ts'
import { bearing } from '../physics/vector.ts'
import { rocketPose } from '../scene/orientation.ts'
import { createLauncher, platformHeight } from './launcher.ts'
import { disposeObject } from './primitives.ts'

const astra = rockets[0]
const staggered = {
  ...astra,
  fins: astra.fins.map((fin, i) => ({ ...fin, rotation: 0.42 + (i * Math.PI) / 4 })),
}

test('feet stay on the ground and the pivot stays aligned with the rocket from horizontal to vertical', () => {
  for (const rocket of [...rockets, staggered]) {
    for (const type of ['rail', 'free', 'tube'] as const) {
      const { group, pivot, height, setAngles } = createLauncher(rocket, type, rocket.length * 1.2)
      assert.equal(height, platformHeight(rocket, type))
      assert.ok(height > launchClearance(rocket))
      for (const elevation of [0, 1, 12, 30, 45, 55, 70, 82, 90]) {
        const azimuth = 34
        assert.ok(setAngles)
        setAngles(elevation, azimuth)
        group.updateMatrixWorld(true)
        const bounds = new T.Box3().setFromObject(group, true)
        assert.ok(Math.abs(bounds.min.y) < 1e-7)
        const pose = rocketPose({ direction: bearing(azimuth, elevation), bank: 0 }, azimuth)
        const body = pose.quaternion.multiply(
          new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 2),
        )
        assert.ok(body.angleTo(pivot.getWorldQuaternion(new T.Quaternion())) < 1e-6)
      }
      disposeObject(group)
    }
  }
})

test('rail stays directly under the rocket in the launch plane regardless of fin rotation', () => {
  for (const rocket of [...rockets, staggered]) {
    const { group, pivot, setAngles } = createLauncher(rocket, 'rail', rocket.length * 1.3)
    const rail = group.getObjectByName('Launch rail')
    assert.ok(rail)
    for (const azimuth of [0, 34, 90, 180, 267, 359]) {
      for (const elevation of [0, 30, 45, 82, 90]) {
        assert.ok(setAngles)
        setAngles(elevation, azimuth)
        group.updateMatrixWorld(true)
        const pose = rocketPose({ direction: bearing(azimuth, elevation), bank: 0 }, azimuth)
        const tail = pivot.getWorldPosition(new T.Vector3())
        const offset = rail.getWorldPosition(new T.Vector3()).sub(tail)
        const axis = new T.Vector3(0, 1, 0).transformDirection(rail.matrixWorld)
        // The launch plane is still defined by the azimuth when pointing straight up.
        const down = new T.Vector3(1, 0, 0).transformDirection(pivot.matrixWorld)
        const distance = offset.dot(down)
        const label = `${rocket.name}, azimuth ${azimuth}°, elevation ${elevation}°`
        assert.ok(Number.isFinite(distance) && distance > 0, label + ' rail below tail')
        assert.ok(Math.abs(offset.dot(pose.x)) < 1e-9, label + ' no sideways offset')
        assert.ok(axis.distanceTo(pose.y) < 1e-9, label + ' parallel to rocket')
      }
    }
    disposeObject(group)
  }
})

test('body and fin sweeps clear the mount, rail and open tube', () => {
  for (const rocket of [...rockets, staggered]) {
    for (const type of ['rail', 'tube', 'free'] as const) {
      const length = rocket.length * 1.3
      const { group, height } = createLauncher(rocket, type, length)
      group.updateMatrixWorld(true)
      const tube = group.getObjectByName('Open launch tube')
      assert.equal(!!tube, type === 'tube')
      assert.equal(!!group.getObjectByName('Launch rail'), type === 'rail')
      if (tube instanceof T.Mesh) {
        assert.ok(tube.geometry.parameters.openEnded && tube.material.transparent)
        assert.ok(Math.abs(new T.Box3().setFromObject(tube).max.y - height - length) < 1e-6)
      }
      const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, 1, 0))
      const r = rocket.diameter / 2
      function clear(angle: number, distance: number, thickness: number) {
        ray.ray.origin.set(distance, height - 0.47 * r, thickness)
        ray.ray.origin.applyAxisAngle(ray.ray.direction, angle)
        assert.equal(ray.intersectObject(group).length, 0, rocket.name + ' ' + type)
      }
      for (let i = 0; i < 24; i++) clear((i * Math.PI) / 12, r, 0)
      for (const set of rocket.fins) {
        const span = Math.max(...set.points.map((p) => p[1]))
        for (let i = 0; i < set.count; i++) {
          const angle = set.rotation + (2 * Math.PI * i) / set.count
          for (let k = 0; k <= 12; k++) {
            for (const side of [-1, 1]) clear(angle, r + (span * k) / 12, side * 0.06 * r)
          }
        }
      }
      disposeObject(group)
    }
  }
})

test('both elevation needles follow the launch axis, including when the base turns through north', () => {
  const launcher = createLauncher(astra, 'rail', 1)
  const needles = launcher.group.getObjectsByProperty('name', 'Elevation needle')
  assert.equal(needles.length, 2)
  for (const az of [0, 19, 170, 268, 360]) {
    for (const el of [0, 30, 45, 82, 90]) {
      launcher.setAngles!(el, az)
      launcher.group.updateMatrixWorld(true)
      for (const needle of needles) {
        const axis = new T.Vector3(1, 0, 0).transformDirection(needle.matrixWorld)
        assert.ok(axis.distanceTo(bearing(az, el)) < 1e-7)
      }
    }
  }
  disposeObject(launcher.group)
})
