import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { emptyInput } from '../flight/recorder.ts'
import type { Config, Frame } from '../types.ts'
import { initialFrame, step } from './index.ts'
import { add, bodyAxes, dot, norm, scale, sub } from './vector.ts'

function freeBody(): Config {
  const config = defaults()
  return {
    ...config,
    control: 'off',
    launcher: 'air',
    airSpeed: 0,
    elevation: 0,
    ground: false,
    windSpeed: 0,
    recovery: 'off',
    rocket: { ...config.rocket, cd: 0 },
    motor: {
      ...config.motor,
      curve: [
        [0, 0],
        [1, 0],
      ],
    },
  }
}

// Reconstruct Iω in world space from the recorded pose. A direction error
// is invisible to checks of kinetic energy and momentum magnitude alone.
function worldMomentum(frame: Frame) {
  const { inertia, products, rate } = frame.rotation!
  const { pitchYaw, pitchRoll, yawRoll } = products!
  const p = inertia.pitch * rate.pitch + pitchYaw * rate.yaw + pitchRoll * rate.roll
  const y = pitchYaw * rate.pitch + inertia.yaw * rate.yaw + yawRoll * rate.roll
  const r = pitchRoll * rate.pitch + yawRoll * rate.yaw + inertia.roll * rate.roll
  const { pitchAxis, yawAxis } = bodyAxes(frame.direction, 0, frame.bank, frame.referenceRight)
  // Positive pitch rotates around -right, positive yaw around down.
  return add(add(scale(yawAxis, -p), scale(pitchAxis, y)), scale(frame.direction, r))
}

const idle = emptyInput()

test('free spin preserves the world angular momentum vector for axial and asymmetric bodies', () => {
  for (const asymmetric of [false, true]) {
    const config = freeBody()
    if (asymmetric) {
      config.elevation = 90
      config.rocket.fins = config.rocket.fins.map((fin, i) =>
        i === 0 ? { ...fin, count: 1, rotation: 0.53 } : fin,
      )
    }
    let frame = initialFrame(config)
    assert.equal(!!frame.rotation!.products!.pitchYaw, asymmetric)
    frame.bank = asymmetric ? -37 : 0
    frame.rotation!.rate = { pitch: 1, yaw: 0, roll: asymmetric ? -20 : 20 }
    const initial = worldMomentum(frame)
    for (let i = 0; i < 1000; i++) {
      frame = step(config, frame, idle)
      const { torque } = frame.rotation!
      assert.ok(Math.hypot(torque.pitch, torque.yaw, torque.roll) < 1e-10)
      assert.ok(Math.abs(norm(frame.direction) - 1) < 1e-12)
      assert.ok(Math.abs(dot(frame.referenceRight, frame.direction)) < 1e-12)
      assert.ok(norm(sub(worldMomentum(frame), initial)) / norm(initial) < 1e-10)
    }
  }
})

test('physics v13 recordings retain the previous mid-bank swing', () => {
  const config = freeBody()
  let frame = initialFrame(config, 13)
  frame.rotation!.rate = { pitch: 1, yaw: 0, roll: 20 }
  for (let i = 0; i < 100; i++) frame = step(config, frame, idle, 13)
  const recorded = { x: 0.5488114757000949, y: -0.8215860144626467, z: -0.1542802157739872 }
  assert.ok(norm(sub(frame.direction, recorded)) < 1e-12)
})
