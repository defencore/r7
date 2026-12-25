import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FlowChannel, width, height } from './flowDemo.ts'

test('flow channel keeps the cylinder stationary and develops a recirculating wake', () => {
  const flow = new FlowChannel()
  const center = 28 * width + 32
  assert.equal(flow.solid[center], 1)
  assert.equal(flow.speed(center), 0)
  assert.ok(Math.abs(flow.speed(0) - 1) < 1e-6)
  for (let n = 0; n < 900; n++) flow.step()
  assert.equal(flow.ticks, 900)
  assert.equal(flow.v[0], 0)
  let reversed = false
  let positive = false,
    negative = false
  for (let i = 0; i < width * height; i++) {
    assert.ok(flow.speed(i) < 2)
    if (flow.solid[i]) assert.equal(flow.speed(i), 0)
    if (i % width > 40) {
      if (flow.u[i] < 0) reversed = true
      if (flow.curl(i) > 0.001) positive = true
      if (flow.curl(i) < -0.001) negative = true
    }
  }
  assert.ok(reversed && positive && negative)
})

test('independent flow channels reproduce the same sequence after reset', () => {
  const first = new FlowChannel()
  const second = new FlowChannel()
  for (let n = 0; n < 64; n++) first.step()
  assert.ok(first.v[0] > 0)
  assert.equal(second.v[0], 0)
  for (let n = 0; n < 64; n++) second.step()
  assert.deepEqual(first.u, second.u)
  assert.deepEqual(first.v, second.v)
})
