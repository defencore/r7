import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import type { Config } from '../types.ts'
import { flightCsv } from './csv.ts'
import { finKey } from './fins.ts'
import { initialFrame, type PhysicsVersion } from './index.ts'

test('wake columns distinguish clean flow, constrained intervals and detached blades across versions', async () => {
  const base = defaults()
  const fins = base.rocket.fins.map((fin, i) => ({ ...fin, name: 'Panel', freeform: i === 0 }))
  const cfg: Config = { ...base, rocket: { ...base.rocket, fins }, control: 'off' }
  const tail = finKey(fins[0].id, 1)
  const fixed = finKey(fins[1].id, 1)
  const start = initialFrame(cfg)
  const guide = { ...start, time: 0.01, onPad: false }
  const exit = { ...guide, time: 0.02, onGuide: false }
  const loss = {
    ...exit,
    time: 0.03,
    wake: {
      [tail]: { pressureRatio: 0.9, angle: -1.25, normal: 0 },
      [fixed]: { pressureRatio: 0.75, angle: 0.5, normal: 0 },
    },
    finFlow: { [tail]: { detached: true, detachedAt: 0.03, stalled: false, efficiency: 1 } },
  }
  const after = { ...loss, time: 0.04, wake: undefined }
  const frames = [start, guide, exit, loss, after]
  async function read(version?: PhysicsVersion) {
    const text = await flightCsv(cfg, frames, version).text()
    const [header, ...rows] = text
      .trimEnd()
      .replaceAll('"', '')
      .split('\r\n')
      .map((line) => line.split(','))
    assert.equal(new Set(header).size, header.length)
    for (const row of rows) assert.equal(row.length, header.length)
    return { header, rows }
  }
  const { header, rows } = await read()
  const legacy = await read(17)
  assert.deepEqual(legacy.header, header)
  for (const [name, current, next] of [
    ['Panel 1 wake pressure ratio', '0.9', ''],
    ['Panel 1 wake angle [deg]', '-1.25', ''],
    ['Panel (1) 1 wake pressure ratio', '0.75', '1'],
    ['Panel (1) 1 wake angle [deg]', '0.5', '0'],
    ['Panel 2 wake pressure ratio', '1', '1'],
    ['Panel 2 wake angle [deg]', '0', '0'],
  ]) {
    const i = header.indexOf(name)
    assert.ok(i >= 0, name)
    assert.deepEqual(
      rows.map((r) => r[i]),
      ['', '', '', current, next],
    )
    assert.ok(legacy.rows.every((r) => r[i] === ''))
  }
})
