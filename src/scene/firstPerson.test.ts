import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MathUtils } from 'three'
import { defaults } from '../flight/models.ts'
import { Recorder } from '../flight/recorder.ts'
import { bearing } from '../physics/vector.ts'
import { CameraRig, defaultView, restoreView, vec } from './camera.ts'
import { orientation, pitchOffset } from './orientation.ts'

test('missing first-person settings start collapsed and saved size is independent of visibility', () => {
  const legacy = restoreView({ camera: 'Trajectory', showMap: false })
  assert.equal(legacy.showFirstPerson, false)
  assert.equal(legacy.largeFirstPerson, false)
  assert.equal(legacy.camera, 'Trajectory')
  assert.equal(legacy.showMap, false)
  const collapsed = restoreView({ ...legacy, showFirstPerson: false, largeFirstPerson: true })
  assert.equal(collapsed.showFirstPerson, false)
  assert.equal(collapsed.largeFirstPerson, true)
})

test('the first-person horizon follows level world rays through pitch, roll and lens changes', () => {
  const rig = new CameraRig()
  const azimuth = 147
  for (const elevation of [-15, 0, 20]) {
    const rec = new Recorder({ ...defaults(), launcher: 'air', azimuth, elevation })
    for (const bank of [-115, 0, 35, 90, 180]) {
      rec.frame.bank = bank
      const angles = orientation(rec.frame, azimuth)
      const roll = MathUtils.degToRad(angles.upAngle)
      for (const zoom of [1, 1.25]) {
        rig.update(rec, { ...defaultView, camera: 'Nose', zoom }, 240, 150, 0)
        const horizon = pitchOffset(angles.elevation, 0, rig.height, rig.camera.fov)
        assert.ok(horizon !== null && Number.isFinite(horizon))
        // Two points at eye height must lie on the same line after undoing HUD roll.
        for (const side of [-12, 12]) {
          const ray = vec(bearing(azimuth + side, 0))
          const p = rig.project(rig.camera.position.clone().addScaledVector(ray, 100))
          assert.ok(p.visible)
          const level = (p.y - rig.height / 2) * Math.cos(roll) - (p.x - rig.width / 2) * Math.sin(roll)
          assert.ok(Math.abs(level - horizon) < 1e-8)
        }
      }
    }
  }
})

test('a vertical nose keeps a finite, centered reticle and a stable pole reading', () => {
  const rig = new CameraRig()
  for (const elevation of [-90, 90]) {
    const rec = new Recorder({ ...defaults(), launcher: 'air', elevation })
    for (const bank of [-90, 0, 135]) {
      rec.frame.bank = bank
      rig.update(rec, { ...defaultView, camera: 'Nose' }, 144, 90, 0)
      const angles = orientation(rec.frame, rec.run.config.azimuth)
      assert.equal(angles.upAngle, 0)
      assert.ok(Math.abs(angles.elevation - elevation) < 1e-8)
      assert.equal(pitchOffset(angles.elevation, 0, rig.height, rig.camera.fov), null)
      assert.equal(pitchOffset(angles.elevation, elevation, rig.height, rig.camera.fov), 0)
      const p = rig.project(rig.camera.position.clone().addScaledVector(vec(rec.frame.direction), 100))
      assert.ok(p.visible && Math.hypot(p.x - rig.width / 2, p.y - rig.height / 2) < 1e-8)
    }
  }
})
