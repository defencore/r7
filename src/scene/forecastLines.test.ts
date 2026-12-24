import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Vector4 } from 'three'
import {
  clipSegment,
  distanceLabels,
  forecastMarkers,
  markerLayout,
  timeColors,
} from './forecastLines.ts'
import { LabelLayout, leadPoints, placeTarget, projectLeads } from './targetLabels.ts'
import { CameraRig, defaultView, restoreView } from './camera.ts'
import { forecast, extendForecast, targetReadings } from '../flight/forecast.ts'
import { balloon, defaults, targetPosition } from '../flight/models.ts'
import { Recorder } from '../flight/recorder.ts'

function marker(seconds: number, x: number, y: number, altitude = 0) {
  return { seconds, x, y, position: { x, y: altitude, z: y } }
}

test('time circles stay on the trace when spaced and separate at crowded map edges', () => {
  assert.deepEqual(timeColors, ['#ff5353', '#ffd43b', '#42e58e'])
  const spaced = [1, 2, 3].map((seconds) => marker(seconds, 25 * seconds, 30))
  for (const mode of ['scene', 'large', 'small'] as const) {
    const direct = markerLayout(spaced, mode, 100, 80)
    assert.ok(direct.every((m) => m.cx === m.x && m.cy === m.y))
    for (const [x, y, dx, dy] of [
      [1, 2, 1, 0],
      [99, 79, 0, -1],
      [50, 40, 0, 0],
    ]) {
      const points = spaced.map(({ seconds }, i) => marker(seconds, x + i * dx, y + i * dy))
      const marks = markerLayout(points, mode, 100, 80)
      assert.deepEqual(
        marks.map(({ x, y, seconds, position }) => ({ x, y, seconds, position })),
        points,
      )
      for (const a of marks) {
        assert.ok(a.cx >= a.r && a.cx <= 100 - a.r && a.cy >= a.r && a.cy <= 80 - a.r)
        for (const b of marks) if (a !== b) assert.ok(Math.hypot(a.cx - b.cx, a.cy - b.cy) > a.r + b.r)
      }
    }
  }
})

test('overlapping paths keep their separate time circles', () => {
  const first = markerLayout(
    [marker(1, 77, 118), marker(2, 90, 45), marker(3, 99, 10)],
    'scene',
    200,
    150,
  )
  const close = [1, 2, 3].map((seconds) => marker(seconds, 112 - seconds * 3, 80))
  const second = markerLayout(close, 'scene', 200, 150, first)
  for (const a of second)
    for (const b of first) assert.ok(Math.hypot(a.cx - b.cx, a.cy - b.cy) > a.r + b.r + 2)
})

test('each balloon links only to matching rocket seconds when samples are missing', () => {
  const rocket = [marker(1, 20, 30), marker(3, 20, 90)]
  const balloons = [
    [marker(2, 80, 60), marker(3, 80, 90)],
    [marker(1, 140, 30), marker(3, 140, 90)],
  ]
  const { links } = forecastMarkers('scene', 200, 150, rocket, balloons)
  assert.equal(links.length, 3)
  for (const { from, to } of links) {
    assert.equal(from.x, 20)
    assert.equal(from.seconds, to.seconds)
  }
  assert.deepEqual(
    new Set(links.map(({ to }) => to.position)),
    new Set([balloons[0][1].position, balloons[1][0].position, balloons[1][1].position]),
  )
  assert.equal(forecastMarkers('scene', 200, 150, [], balloons).links.length, 0)
  assert.equal(forecastMarkers('scene', 200, 150, rocket, []).links.length, 0)
})

test('link strength follows 3D separation even when map positions coincide', () => {
  const rocket = [marker(1, 20, 30, 10)]
  const near = marker(1, 23, 34, 22)
  const far = marker(1, 20, 30, 210)
  const [faint, clear] = forecastMarkers('small', 200, 150, rocket, [[near], [far]]).links
  assert.equal(faint.distance, 200)
  assert.equal(clear.distance, 13)
  assert.ok(clear.strength > faint.strength)
  const projected = { ...near, x: 180, y: 120 }
  const [other] = forecastMarkers('scene', 200, 150, rocket, [[projected]]).links
  assert.equal(other.strength, clear.strength)
})

test('crowded balloon labels follow rocket order to avoid crossing links', () => {
  const rocket = [1, 2, 3].map((s) => marker(s, 30, 40 * s))
  const balloon = [1, 2, 3].map((s) => marker(s, 140, 80 - s))
  const { links } = forecastMarkers('scene', 200, 150, rocket, [balloon])
  assert.equal(links.length, 3)
  for (const a of links) for (const b of links) if (a.from.cy < b.from.cy) assert.ok(a.to.cy < b.to.cy)
})

test('short links display true distances without covering other labels or circles', () => {
  const layout = new LabelLayout(320, 240)
  const rocket = [1, 2, 3].map((s) => marker(s, 160, 120))
  const other = [1, 2, 3].map((s) => marker(s, 160, 120, s * 4.5))
  const { links, marks } = forecastMarkers('scene', layout.width, layout.height, rocket, [other])
  for (const { cx, cy, r } of marks) layout.occupied.push({ x: cx, y: cy, rx: r, ry: r })
  const labels = distanceLabels(links, 'scene', layout, (text) => text.length * 7)
  assert.deepEqual(
    labels.map((label) => label.text),
    ['4.5 m', '9.0 m', '14 m'],
  )
  assert.deepEqual(
    labels.map((label) => label.color),
    timeColors,
  )
  for (const a of labels) {
    for (const b of layout.occupied) {
      if (a.x === b.x && a.y === b.y) continue
      assert.ok(Math.abs(a.x - b.x) >= a.rx + b.rx || Math.abs(a.y - b.y) >= a.ry + b.ry)
    }
  }
})

test('balloon readouts stay in bounds and separate near a corner', () => {
  const layout = new LabelLayout(375, 250)
  const anchor = { x: 18, y: 12, radius: 7 }
  const first = placeTarget(layout, anchor, 58, 28)
  const second = placeTarget(layout, anchor, 58, 28)
  assert.ok(first && second)
  assert.ok(Math.abs(first.x - second.x) >= 116 || Math.abs(first.y - second.y) >= 56)
  for (const { x, y, rx, ry } of [first, second]) {
    assert.ok(x >= rx && x <= layout.width - rx && y >= ry && y <= layout.height - ry)
  }
})

test('lead diamonds include all balloons, distinguish fallback positions and fit without paths', () => {
  const close = { ...balloon(0), east: 40, north: 30, altitude: 35 }
  const far = { ...balloon(1), east: 440 }
  const rec = new Recorder(defaults(), [close, far])
  const readings = targetReadings(rec)
  const points = leadPoints(readings, rec.frame.time)
  assert.equal(points.length, 2)
  assert.ok(points[0].reading.lead)
  assert.equal(points[1].reading.lead, null)
  assert.equal(points[1].seconds, readings[1].closestSeconds)
  for (const p of points) assert.deepEqual(p.position, targetPosition(p.reading.target, p.seconds))
  const view = restoreView({ camera: 'Trajectory' })
  const rig = new CameraRig()
  rig.update(rec, view, 970, 620, 0, forecast(rec, view), points)
  const layout = new LabelLayout(rig.width, rig.height)
  assert.equal(projectLeads(layout, points, (p) => rig.project(p)).length, 2)
  assert.equal(projectLeads(layout, points, () => ({ x: 1, y: 1, visible: false })).length, 0)
  assert.equal(restoreView({ showLeadPoints: false }).showLeadPoints, false)
})

test('projected segments are clipped at the view edges before perspective division', () => {
  const strokes: number[][] = []
  const line = {
    segment(...xy: number[]) {
      strokes.push(xy)
    },
  }
  clipSegment(new Vector4(-2, 0, 0, 1), new Vector4(2, 0, 0, 1), 400, 300, line)
  clipSegment(new Vector4(0, 0, -2, 1), new Vector4(0, 0.8, 0, 1), 400, 300, line)
  clipSegment(new Vector4(0, -1, -2, -1), new Vector4(0, 1, -2, -1), 400, 300, line)
  clipSegment(new Vector4(0, 2, 0, 1), new Vector4(0, 3, 0, 1), 400, 300, line)
  assert.deepEqual(
    strokes.map((row) => row.map(Math.round)),
    [
      [0, 150, 400, 150],
      [200, 90, 200, 30],
    ],
  )
})

test('Trajectory frames both forecast layers and switching to Follow restores the normal lens', () => {
  const rec = new Recorder({ ...defaults(), control: 'manual' }, [balloon(0)])
  const view = restoreView({ camera: 'Trajectory', showPrediction: true, showTargetPaths: true })
  forecast(rec, view)
  while (extendForecast(rec)) {
    /* finish the descent */
  }
  const paths = forecast(rec, view)
  const rig = new CameraRig()
  rig.update(rec, view, 1030, 570, 0, paths)
  for (const sample of [...paths.rocket, ...paths.balloons[0].points]) {
    const p = rig.project(sample)
    assert.ok(p.visible && p.x >= 0 && p.x <= rig.width && p.y > 60 && p.y < 370)
  }
  rig.update(rec, defaultView, 1030, 570, 0)
  assert.equal(rig.camera.zoom, 1)
  assert.equal(rig.offsetY, 0)
  assert.ok(!rig.camera.view?.enabled)
  const fresh = new CameraRig()
  fresh.update(rec, defaultView, 1030, 570, 0)
  assert.deepEqual(rig.project(rec.frame.position), fresh.project(rec.frame.position))
})
