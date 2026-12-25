import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { defaults } from '../flight/models.ts'
import { Recorder } from '../flight/recorder.ts'
import { rocketPose, setChuteOrientation } from './orientation.ts'

function canopy() {
  const craft = new T.Group()
  const chute = new T.Group()
  craft.add(chute)
  const axis = () => new T.Vector3(0, 1, 0).applyQuaternion(chute.getWorldQuaternion(new T.Quaternion()))
  return { craft, chute, axis }
}

test('a loaded canopy follows recorded world drag through ascent, descent and replay seeks', () => {
  const config = defaults()
  const rec = new Recorder({ ...config, main: { ...config.main, trigger: 'timer', time: 1 } })
  rec.toggle()
  rec.tick(6)
  const { craft, chute, axis } = canopy()
  for (const time of [1.17, 5, 1.17]) {
    rec.seek(time)
    const frame = rec.frame
    assert.ok(frame.main && frame.dragForce && frame.canopyLoad)
    const expected = new T.Vector3().copy(frame.dragForce).normalize()
    assert.ok(time < 2 ? expected.y < 0 : expected.y > 0)
    craft.quaternion.copy(rocketPose(frame, config.azimuth).quaternion)
    setChuteOrientation(chute, craft, frame, 13)
    assert.ok(axis().distanceTo(expected) < 1e-8)
  }
})

test('weak or missing drag and legacy replays reset the chute to world up regardless of roll', () => {
  const { craft, chute, axis } = canopy()
  craft.rotation.set(0.4, 0.5, -1.2)
  const loaded = { canopyLoad: 1, dragForce: { x: 0, y: -2, z: 0 } }
  for (const frame of [
    {},
    { canopyLoad: 1 },
    { ...loaded, canopyLoad: 0 },
    { ...loaded, dragForce: { x: 1e-12, y: 0, z: 0 } },
    { ...loaded, dragForce: { x: 0, y: 0, z: 0 } },
  ]) {
    setChuteOrientation(chute, craft, loaded, 13)
    assert.ok(axis().y < -0.999999)
    setChuteOrientation(chute, craft, frame, 13)
    assert.ok(axis().y > 0.999999)
  }
  setChuteOrientation(chute, craft, loaded, 13)
  setChuteOrientation(chute, craft, loaded, 12)
  assert.ok(axis().y > 0.999999)
})
