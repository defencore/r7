import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { Recorder } from '../flight/recorder.ts'
import { CameraRig, defaultView, type View } from './camera.ts'
import { viewHeading } from './viewHeading.ts'

function read(rig: CameraRig, rec: Recorder, view: Partial<View>) {
  rig.update(rec, { ...defaultView, ...view }, 1080, 640, 0.17)
  return viewHeading(rig.camera)
}

test('external compass follows the camera orbit through north independently of the vehicle', () => {
  const rec = new Recorder({ ...defaults(), azimuth: 90 })
  const rig = new CameraRig()
  for (const camera of ['Follow', 'Close-up', 'Trajectory'] as const) {
    for (const expected of [0, 0.01, 90, 180, 270, 359.99]) {
      const actual = read(rig, rec, { camera, orbit: (-expected * Math.PI) / 180, tilt: 0.65 })
      assert.ok(Math.abs(actual - expected) < 1e-8)
    }
  }
})

test('onboard compass tracks free look and returns to recorded heading on lock and seek', () => {
  const rig = new CameraRig()
  const rec = new Recorder({ ...defaults(), azimuth: 17, elevation: 56, control: 'manual' })
  rec.toggle()
  rec.input.yaw = 1
  rec.tick(1.5)
  for (const camera of ['Nose', 'Chase'] as const) {
    for (const time of [0, 0.7, 1.5, 0.1, 1.5]) {
      rec.seek(time)
      const { x, z } = rec.frame.direction
      const expected = ((Math.atan2(x, -z) * 180) / Math.PI + 360) % 360
      const free = read(rig, rec, { camera, freeLook: true, lookX: 0.6, lookY: 0.1 })
      assert.ok(Math.abs(free - expected) > 1)
      assert.ok(Math.abs(read(rig, rec, { camera }) - expected) < 1e-8)
    }
  }
})

test('vertical camera uses its screen-right axis without depending on the previous view', () => {
  const rig = new CameraRig()
  for (const elevation of [90, -90]) {
    for (const azimuth of [0, 45, 90, 190, 270, 359]) {
      const rec = new Recorder({ ...defaults(), azimuth, elevation })
      read(rig, rec, { camera: 'Follow', orbit: 1.2 })
      assert.ok(Math.abs(read(rig, rec, { camera: 'Nose' }) - azimuth) < 1e-8)
    }
  }
})
