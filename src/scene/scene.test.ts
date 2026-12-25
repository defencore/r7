import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { createBalloons } from './balloons.ts'
import { orientation, rocketPose } from './orientation.ts'
import { balloon, defaults, targetPosition } from '../flight/models.ts'
import { CameraRig, defaultView, launchView, restoreView, vec, type View } from './camera.ts'
import { updateKeys } from '../flight/keyboard.ts'
import { Recorder } from '../flight/recorder.ts'

test('all optional flight aids start off and can be restored independently', () => {
  const aids = [
    'showMap',
    'showFirstPerson',
    'showGuide',
    'showTrail',
    'showPrediction',
    'showTargetPaths',
    'showLeadPoints',
    'showWind',
  ] as const
  for (const key of aids) {
    assert.equal(defaultView[key], false, key)
    assert.equal(restoreView()[key], false, key)
    const view = restoreView({ [key]: true })
    assert.deepEqual(
      aids.filter((other) => view[other]),
      [key],
    )
  }
})

test('world up in body coordinates tracks the actual rocket roll and pitch', () => {
  const pose = { direction: { x: 1, y: 0, z: 0 }, bank: 0 }
  const read = (bank: number) => orientation({ ...pose, bank }, 90)
  assert.ok(Math.abs(read(0).upAngle) < 1e-6)
  assert.ok(Math.abs(read(90).upAngle + 90) < 1e-6)
  assert.ok(Math.abs(read(-90).upAngle - 90) < 1e-6)
  assert.ok(Math.abs(Math.abs(read(180).upAngle) - 180) < 1e-6)
  assert.equal(orientation({ ...pose, direction: { x: 0, y: 1, z: 0 } }, 90).elevation, 90)
  assert.equal(orientation({ ...pose, direction: { x: 0, y: -1, z: 0 } }, 90).elevation, -90)
  for (const bank of [-156, -47, 0, 89, 160, 335]) {
    const frame = { bank, direction: { x: 0.5, y: 0.51, z: 0.37 } }
    const worldUpInBody = new T.Vector3(0, 1, 0).applyQuaternion(
      rocketPose(frame, 68).quaternion.invert(),
    )
    const angle = (orientation(frame, 68).upAngle * Math.PI) / 180
    const expected = new T.Vector2(worldUpInBody.x, worldUpInBody.z).normalize()
    assert.ok(expected.dot(new T.Vector2(Math.sin(angle), Math.cos(angle))) > 0.99999)
  }
})

test('zero roll launches upright on every bearing, including near vertical', () => {
  const rig = new CameraRig()
  for (const azimuth of [0, 2, 90, 148, 180, 270, 360]) {
    for (const elevation of [1, 30, 56, 82, 89.999, 90]) {
      const rec = new Recorder({ ...defaults(), azimuth, elevation })
      const { direction, position } = rec.frame
      const { x, y, z } = rocketPose(rec.frame, azimuth)
      const reading = orientation(rec.frame, azimuth)
      assert.ok(Math.abs(reading.elevation - elevation) < 1e-6)
      assert.ok(Math.abs(reading.upAngle) < 1e-6)
      assert.ok(x.clone().cross(y).dot(z) > 0.999999)
      assert.ok(y.dot(direction) > 0.999999 && y.y > 0)
      for (const camera of ['Chase', 'Nose'] as const) {
        rig.update(rec, { ...defaultView, camera }, 900, 600, 0.17)
        const worldUp = new T.Vector3(0, 1, 0).transformDirection(rig.camera.matrixWorldInverse)
        assert.ok(Math.abs(worldUp.x) < 1e-6 && worldUp.y > -1e-6)
        assert.ok(rig.camera.getWorldDirection(new T.Vector3()).dot(direction) > 0.999999)
        if (camera === 'Chase') {
          const nose = vec(position).addScaledVector(vec(direction), rec.run.config.rocket.length)
          assert.ok(rig.project(nose).y < rig.project(position).y)
        }
      }
    }
  }
})

test('locked Chase and Nose stay parallel and centered through steering, zoom, roll and replay', () => {
  const config = {
    ...defaults(),
    azimuth: 2,
    elevation: 56,
    control: 'manual' as const,
    recovery: 'off' as const,
  }
  const rec = new Recorder(config)
  const rig = new CameraRig()
  rec.toggle()
  rec.input.yaw = 1
  rec.tick(1)
  rec.input.yaw = 0
  rec.tick(3.6)
  rec.input.roll = 1
  rec.tick(1.2)
  assert.ok(rec.latest.bank > 90)
  const saved = restoreView({ ...defaultView, camera: 'Chase', lookX: 2, lookY: -1, freeLook: true })
  assert.equal(saved.freeLook, false)
  assert.equal(saved.lookX, 0)
  assert.equal(saved.lookY, 0)
  for (const t of [0, 4.5, 4.49, 5.74, 1.2, 5.33, 4.5]) {
    rec.seek(t)
    const { direction, position } = rec.frame
    const pose = rocketPose(rec.frame, config.azimuth)
    for (const zoom of [0.75, 1, 1.6, 2.4]) {
      for (const camera of ['Chase', 'Nose'] as const) {
        rig.update(rec, { ...saved, camera, zoom, lookX: 2, lookY: 1 }, 1160, 1096, 0.15)
        assert.ok(rig.camera.getWorldDirection(new T.Vector3()).dot(direction) > 1 - 1e-10)
        const screenUp = new T.Vector3(0, 1, 0).applyQuaternion(rig.camera.quaternion)
        assert.ok(screenUp.dot(pose.z) > 1 - 1e-10)
        if (camera === 'Nose') continue
        const nose = vec(position).addScaledVector(pose.y, config.rocket.length)
        const tail = rig.project(position)
        assert.ok(Math.abs(tail.x - 580) < 1e-7 && Math.abs(rig.project(nose).x - 580) < 1e-7)
        assert.ok(Math.abs(tail.y / 1096 - 0.78) < 1e-8)
        const left = rig.project(vec(position).addScaledVector(pose.x, -0.09))
        const right = rig.project(vec(position).addScaledVector(pose.x, 0.09))
        assert.ok(Math.abs(left.y - right.y) < 1e-7)
      }
    }
  }
})

test('turns, vertical reversals and recovery render exactly the recorded roll', () => {
  for (const config of [
    { ...defaults(), control: 'manual' as const, recovery: 'off' as const, elevation: 56, azimuth: 2 },
    { ...defaults(), recovery: 'off' as const, elevation: 90, windSpeed: 0 },
    defaults(),
  ]) {
    const rec = new Recorder(config)
    rec.toggle()
    rec.input.yaw = 1
    rec.tick(14)
    let last = rocketPose(rec.run.frames[0], config.azimuth)
    let bank = rec.run.frames[0].bank
    for (const frame of rec.run.frames.slice(1)) {
      const next = rocketPose(frame, config.azimuth)
      const swing = next.y.angleTo(last.y)
      // The path of the body bounds the displacement of its nose. Fast
      // turns can legitimately exceed the old animation cap.
      assert.ok(swing <= (frame.rotation?.sweptAngle ?? 0) + 1e-7)
      // Asymmetric wake coverage can cause real bank even without Q/E.
      // Check the signed twist after parallel transport of the right axis.
      const expected = last.x
        .clone()
        .applyQuaternion(new T.Quaternion().setFromUnitVectors(last.y, next.y))
        .applyAxisAngle(next.y, T.MathUtils.degToRad(frame.bank - bank))
      if ((frame.rotation?.substeps ?? 0) <= 1) assert.ok(next.x.distanceTo(expected) < 1e-7)
      // With several substeps the transported axis follows the whole path,
      // which may differ from transport over a single shortest arc.
      const recorded = vec(frame.referenceRight).applyAxisAngle(next.y, T.MathUtils.degToRad(frame.bank))
      assert.ok(next.x.distanceTo(recorded) < 1e-7)
      if (config.control === 'off') assert.ok(Math.abs(frame.bank) < 1e-7)
      bank = frame.bank
      last = next
    }
  }
})

test('a fresh launch fixes an inverted saved orbit and keeps usable camera preferences', () => {
  const rec = new Recorder({ ...defaults(), azimuth: 2, elevation: 56 })
  const rig = new CameraRig()
  const saved: View = {
    ...defaultView,
    camera: 'Close-up',
    orbit: Math.PI / 2,
    tilt: 1.35,
    zoom: 1.25,
    showMap: true,
  }
  function screenRise(view: View) {
    rig.update(rec, view, 900, 600, 0.17)
    const { direction, position } = rec.frame
    const tip = vec(position).addScaledVector(vec(direction), rec.run.config.rocket.length)
    return rig.project(position).y - rig.project(tip).y
  }
  assert.ok(screenRise(saved) < 0)
  const aligned = launchView(saved, rec, 900, 600)
  assert.ok(screenRise(aligned) > 0)
  assert.equal(aligned.camera, saved.camera)
  assert.equal(aligned.zoom, saved.zoom)
  assert.equal(aligned.showMap, saved.showMap)
  const side = { ...saved, orbit: 0.42, tilt: 0.5 }
  assert.equal(launchView(side, rec, 900, 600), side)
  for (const camera of ['Chase', 'Nose'] as const) {
    const fresh = launchView({ ...saved, camera, lookX: 3.1, lookY: -0.9 }, rec, 900, 600)
    assert.equal(fresh.lookX, 0)
    assert.equal(fresh.lookY, 0)
  }
  rec.toggle()
  rec.tick(1)
  rec.seek(0)
  assert.equal(launchView(saved, rec, 900, 600), saved)
})

test('3D keys turn the nose along the onboard axes at zero roll and after banking', () => {
  const config = {
    ...defaults(),
    control: 'manual' as const,
    launcher: 'air' as const,
    windSpeed: 0,
    airSpeed: 40,
    azimuth: 2,
    elevation: 56,
  }
  for (const bank of [0, 90, -130, 180]) {
    const move = (key: string) => {
      const rec = new Recorder(config)
      rec.frame.bank = bank
      rec.toggle()
      updateKeys(rec, new Set([key]))
      rec.tick(0.01)
      // Aft surfaces first push the tail opposite the requested nose turn.
      return vec(rec.frame.direction)
    }
    const pose = rocketPose({ ...new Recorder(config).frame, bank }, config.azimuth)
    assert.ok(move('KeyW').sub(move('KeyS')).dot(pose.z) > 0)
    assert.ok(move('KeyD').sub(move('KeyA')).dot(pose.x) > 0)
    assert.deepEqual(move('ArrowUp'), move('KeyW'))
    assert.deepEqual(move('ArrowRight'), move('KeyD'))
  }
})

test('body instruments stay fixed through viewpoint changes on the same replay frame', () => {
  const rig = new CameraRig()
  const rec = new Recorder(defaults())
  rec.toggle()
  rec.tick(8)
  rec.seek(0.6)
  const frame = rec.frame
  const angles = orientation(frame, rec.run.config.azimuth)
  for (const mode of ['Follow', 'Close-up', 'Trajectory', 'Chase', 'Nose'] as const) {
    const view: View = {
      ...defaultView,
      camera: mode,
      freeLook: true,
      lookX: 0.94,
      lookY: 0.52,
      orbit: 0.61,
      tilt: 0.4,
    }
    rig.update(rec, view, 900, 600, 0.17)
    assert.deepEqual(orientation(rec.frame, rec.run.config.azimuth), angles)
    assert.equal(rec.frame, frame)
  }
})

test('balloons share the world depth buffer and move deterministically across the ground', () => {
  const target = { ...balloon(0), east: 0, altitude: 100, north: 230, motion: 'random' as const }
  const { group, update } = createBalloons([target])
  const mesh = group.children[0] as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>
  assert.ok(mesh.material.depthTest && mesh.material.depthWrite && !mesh.material.transparent)
  const eye = new T.Vector3(0, 100, 1)
  const rocket = new T.Mesh(new T.CylinderGeometry(0.04, 0.04, 0.85), new T.MeshBasicMaterial())
  rocket.position.set(0, 100, 0)
  rocket.updateMatrixWorld()
  group.updateMatrixWorld()
  const ray = new T.Raycaster(eye, new T.Vector3(0, 0, -1))
  const hits = ray.intersectObjects([mesh, rocket])
  assert.equal(hits[0].object, rocket)
  assert.ok(hits.some((hit) => hit.object === mesh && hit.distance > 200))
  update(6)
  const pos = mesh.position.clone()
  assert.deepEqual({ ...pos }, targetPosition(target, 6))
  update(21)
  update(6)
  assert.deepEqual(mesh.position, pos)
})

test('the pad, tail and guide fit in the initial view at physical scale', () => {
  for (const [width, height] of [
    [1030, 571],
    [565, 412],
    [360, 462],
  ]) {
    for (const launcher of ['rail', 'tube', 'free', 'air'] as const) {
      for (const elevation of [0, 45, 82, 90]) {
        const config = { ...defaults(), launcher, elevation, airAltitude: 5000 }
        const rec = new Recorder(config)
        const rig = new CameraRig()
        rig.update(rec, defaultView, width, height, 0)
        const { direction, position, onGuide } = rec.frame
        const length = onGuide ? config.railLength : config.rocket.length
        assert.equal(rig.scale, 1)
        const tip = vec(position).addScaledVector(vec(direction), length)
        const base = launcher === 'air' ? position : new T.Vector3()
        for (const point of [tip, position, base]) {
          const p = rig.project(point)
          assert.ok(p.visible && p.x > 0 && p.x < width && p.y > 0 && p.y < height)
        }
        if (onGuide) {
          rig.update(rec, { ...defaultView, zoom: 0.05 }, width, height, 0)
          assert.equal(rig.scale, 1)
        }
      }
    }
  }
})

test('camera keeps the vehicle in view when descending through an absent surface', () => {
  const config = {
    ...defaults(),
    launcher: 'air' as const,
    ground: false,
    airAltitude: 1,
    elevation: 0,
    recovery: 'off' as const,
  }
  const rec = new Recorder(config)
  rec.toggle()
  rec.tick(5)
  assert.ok(rec.frame.position.y < 0)
  const rig = new CameraRig()
  for (const camera of ['Close-up', 'Follow', 'Trajectory'] as const) {
    rig.update(rec, { ...defaultView, camera }, 1030, 571, 0)
    const { x, y, visible } = rig.project(rec.frame.position)
    assert.ok(visible && x > 0 && x < 1030 && y > 0 && y < 571, camera)
  }
})
