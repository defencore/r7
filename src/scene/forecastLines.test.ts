import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Vector4 } from 'three'
import { clipSegment } from './forecastLines.ts'
import { CameraRig, defaultView, restoreView } from './camera.ts'
import { forecast, extendForecast } from '../flight/forecast.ts'
import { balloon, defaults } from '../flight/models.ts'
import { Recorder } from '../flight/recorder.ts'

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
