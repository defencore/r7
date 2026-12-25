import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults } from '../flight/models.ts'
import { emptyInput } from '../flight/recorder.ts'
import type { Config } from '../types.ts'
import { airframe } from './airframe.ts'
import { flightCsv } from './csv.ts'
import { initialFrame, step } from './index.ts'

// R7 quotes text fields, including names containing commas and double quotes.
function fields(line: string) {
  return Array.from(line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g), ([, value]) =>
    value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value,
  )
}

test('fixed fins report stall and passive force with no steering, keeping v12 fields blank', async () => {
  const base = defaults()
  const cfg: Config = {
    ...base,
    launcher: 'air',
    elevation: 0,
    azimuth: 90,
    airSpeed: 10,
    windAzimuth: 0,
    windSpeed: 20,
    control: 'off',
    recovery: 'off',
    finIds: [],
    rocket: {
      ...base.rocket,
      fins: base.rocket.fins.map((fin) => ({
        ...fin,
        name: 'Fixed, pair',
        freeform: false,
        rotation: 0,
      })),
    },
  }
  const { blades, hinges } = airframe(cfg)
  assert.equal(hinges.length, 0)
  assert.ok(blades.length > 0)

  for (const version of [13, 12] as const) {
    const first = initialFrame(cfg, version)
    const frame = step(cfg, first, emptyInput(), version)
    const csv = await flightCsv(cfg, [first, frame], version).text()
    const [header, start, row] = csv.trimEnd().split(/\r?\n/).map(fields)
    assert.equal(start.length, header.length)
    assert.equal(row.length, header.length)
    function cell(name: string) {
      const index = header.indexOf(name)
      assert.ok(index >= 0, 'Missing CSV column ' + name)
      assert.equal(header.lastIndexOf(name), index, 'Duplicate CSV column ' + name)
      return row[index]
    }

    assert.equal(cell('simulate_fin_loss'), '')
    for (const axis of ['x', 'y', 'z'] as const) {
      const steering = cell('fin_' + axis + '_N')
      assert.notEqual(steering, '')
      assert.equal(Number(steering), 0)
      const passive = cell('crossflow_' + axis + '_N')
      if (version === 12) {
        assert.equal(passive, '')
      } else {
        assert.ok(frame.crossflow)
        assert.notEqual(passive, '')
        assert.ok(Math.abs(Number(passive) - frame.crossflow.force[axis]) < 1e-6)
      }
    }
    if (version === 13) {
      assert.ok(frame.crossflow && Math.abs(frame.crossflow.force.z) > 0)
      assert.ok(blades.some((blade) => frame.finFlow?.[blade.key]?.stalled))
    }
    for (const blade of blades) {
      const prefix = blade.label + ' ' + blade.index
      const stalled = cell(prefix + ' stalled')
      const efficiency = cell(prefix + ' efficiency')
      if (version === 12) {
        assert.equal(stalled, '')
        assert.equal(efficiency, '')
        continue
      }
      const flow = frame.finFlow?.[blade.key]
      assert.equal(stalled, flow?.stalled ? '1' : '0')
      assert.notEqual(efficiency, '')
      assert.ok(Math.abs(Number(efficiency) - (flow?.efficiency ?? 1)) < 1e-6)
    }
  }
})
