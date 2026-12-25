import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { defaults } from '../flight/models.ts'
import { finKey } from '../physics/fins.ts'
import { groundClearance } from '../physics/ground.ts'
import { initialFrame } from '../physics/index.ts'
import { finLoads } from '../physics/loads.ts'
import { splitControls } from '../physics/routing.ts'
import { createRocket, setDeflections } from '../vehicle/rocket.ts'
import { positionFins } from '../vehicle/finPositions.ts'
import { disposeObject } from '../vehicle/primitives.ts'

const config = { ...defaults(), control: 'manual' as const }
const { rocket } = config
const [tail, trim] = rocket.fins
const neutral = { pitch: 0, yaw: 0, roll: 0 }
const deflected = { ...neutral, roll: 1 }
const frame = { finReference: rocket.length / 2 }

function near(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-10, `${a} != ${b}`)
}

test('each row pivots about its own marked axis without moving its neutral surface', () => {
  const body = createRocket(rocket, new T.Texture())
  const guides = body.getObjectsByProperty('name', 'Hinge axis')
  assert.equal(guides.length, tail.count + trim.count)
  const blade = guides[0].parent!.children.find((part) => part !== guides[0])!
  const neutralOrigin = blade.getWorldPosition(new T.Vector3())
  const atHeight = (index: number) => guides[index].getWorldPosition(new T.Vector3()).y
  for (const percent of [0, 100, 67]) {
    const options = { ...config, hingePercent: { [tail.id]: percent, [trim.id]: 15 } }
    setDeflections(body, options, neutral, frame, true)
    assert.ok(guides.every((guide) => guide.visible))
    const center = (0.171 * percent) / 100
    near(atHeight(0), rocket.length - tail.offset - center)
    near(atHeight(tail.count), rocket.length - trim.offset - 0.054 * 0.15)
    near(blade.getWorldPosition(new T.Vector3()).distanceTo(neutralOrigin), 0)
    const onAxis = new T.Vector3(0.01, -center, 0)
    const point = blade.localToWorld(onAxis.clone())
    const edge = blade.localToWorld(onAxis.clone().add(new T.Vector3(0, 0.03, 0)))
    setDeflections(body, options, deflected, frame, true)
    near(point.distanceTo(blade.localToWorld(onAxis)), 0)
    assert.ok(edge.distanceTo(blade.localToWorld(new T.Vector3(0.01, 0.03 - center, 0))) > 0.001)
    near(atHeight(0), point.y)
  }
  // Reusing this same mesh for an older recording must reset the pivot.
  setDeflections(body, config, neutral, frame, false)
  near(atHeight(0), rocket.length - tail.offset - 0.171 * 0.47)
  assert.ok(guides.every((guide) => !guide.visible))
  disposeObject(body)
})

test('moving a row translates the whole mesh and its hinge without changing the pivot or other rows', () => {
  const shifted = positionFins(rocket, { [tail.id]: -32 })
  const setup = { ...config, hingePercent: { [tail.id]: 28 } }
  const poses = [rocket, shifted.rocket].map((design) => {
    const body = createRocket(design, new T.Texture())
    setDeflections(body, setup, deflected, frame, true)
    const positions = body.getObjectsByProperty('name', 'Hinge axis').map((marker) => {
      const blade = marker.parent!.children.find((c) => c !== marker)!
      return [marker, blade].map((object) => object.getWorldPosition(new T.Vector3()))
    })
    disposeObject(body)
    return positions
  })
  for (const [index, row] of poses[1].entries()) {
    const travel = index < tail.count ? 0.032 : 0
    for (const [i, point] of row.entries()) {
      const delta = point.clone().sub(poses[0][index][i])
      near(delta.distanceTo(new T.Vector3(0, travel, 0)), 0)
    }
  }
})

test('hinge guides are restricted to attached, selected fins before launch', () => {
  const body = createRocket(rocket, new T.Texture())
  const guides = body.getObjectsByProperty('name', 'Hinge axis')
  const setup = { ...config, finIds: [tail.id] }
  setDeflections(body, setup, deflected, frame, true)
  for (const [i, guide] of guides.entries()) {
    assert.equal(guide.visible, i < tail.count)
    assert.equal(guide.parent!.rotation.x !== 0, i < tail.count)
  }
  const lost = { detached: true, stalled: false, efficiency: 0 }
  const finFlow = { [finKey(tail.id, 1)]: lost }
  setDeflections(body, setup, neutral, { ...frame, finFlow }, true)
  assert.ok(!guides[0].visible && !guides[0].parent!.visible && guides[1].visible)
  setDeflections(body, setup, deflected, frame, false)
  assert.ok(guides[0].parent!.visible && guides.every((guide) => !guide.visible))
  assert.notEqual(guides[0].parent!.rotation.x, 0)
  setDeflections(body, { ...setup, control: 'off' }, deflected, frame, true)
  assert.ok(guides.every((guide) => !guide.visible && guide.parent!.rotation.x === 0))
  disposeObject(body)
})

test('the displayed angle follows an individually loaded servo, including when the stick has centered', () => {
  const body = createRocket(rocket, new T.Texture())
  const [first, second] = body.getObjectsByProperty('name', 'Hinge axis')
  const lagged = { ...neutral, deflections: { [finKey(tail.id, 1)]: 0.25 } }
  setDeflections(body, config, lagged, frame, false)
  near(first.parent!.rotation.x, -T.MathUtils.degToRad(config.finLimit * 0.25))
  near(second.parent!.rotation.x, 0)
  setDeflections(body, config, neutral, frame, false)
  near(first.parent!.rotation.x, 0)
  disposeObject(body)
})

test('a split setup uses the same pairs on the launch preview, the flight mesh and the recorded angles', () => {
  const body = createRocket(rocket, new T.Texture())
  const guides = body.getObjectsByProperty('name', 'Hinge axis')
  const setup = { ...config, ...splitControls(tail, trim) }
  const start = initialFrame(setup)
  for (const [command, expected] of [
    [{ ...neutral, pitch: 1 }, [0, 1, 0, -1, 0, 0, 0, 0]],
    [{ ...neutral, yaw: -1 }, [-1, 0, 1, 0, 0, 0, 0, 0]],
    [deflected, [0, 0, 0, 0, 1, 1, 1, 1]],
    [{ pitch: 0.5, yaw: 1, roll: -1 }, [1, 0.5, -1, -0.5, -1, -1, -1, -1]],
  ] as const) {
    const sample = { ...start, ...command }
    const loads = finLoads(setup, sample)
    for (const preview of [true, false]) {
      setDeflections(body, setup, command, sample, preview)
      for (const [i, guide] of guides.entries()) {
        near(loads[i].angle, expected[i] * setup.finLimit)
        near(guide.parent!.rotation.x, -T.MathUtils.degToRad(loads[i].angle))
      }
    }
  }
  // A replay without custom routing can reuse this mesh.
  setDeflections(body, config, deflected, start, false)
  assert.ok(guides.every((guide) => guide.parent!.rotation.x !== 0))
  disposeObject(body)
})

test('roll on the smaller row leaves tail clearance unchanged when roll is unassigned there', () => {
  const setup = { ...config, ...splitControls(tail, trim), elevation: 0 }
  const start = { ...initialFrame(setup), bank: 35 }
  const turned = { ...start, roll: 1 }
  near(groundClearance(setup, turned), groundClearance(setup, start))
  assert.ok(groundClearance(config, turned) < groundClearance(config, start))
})
