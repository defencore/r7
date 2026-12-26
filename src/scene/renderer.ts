import { sampleTime } from '../physics/clock.ts'
import * as T from 'three'
import {
  createRocket,
  createLauncher,
  createChute,
  createExhaust,
  disposeObject,
  setDeflections,
} from '../vehicle'
import { orientation, rocketPose, setChuteOrientation } from './orientation'
import { drawFirstPersonScale } from './firstPerson'
import { CameraRig, defaultView, mounted, type View } from './camera'
import { viewHeading } from './viewHeading'
import { projectLauncher, type LaunchProjection } from './launchProjection'
import { drawWorldOverlay } from './sky'
import { centerMarks } from './centers'
import { createCenterRings, drawCenterLabels } from './centerRings'
import { createBalloons } from './balloons'
import { createWorld } from './world'
import { createWindsock } from './windsock'
import { canopyFill } from '../physics/airframe'
import type { Recorder } from '../flight/recorder'
import { forecast, targetReadings, type Forecast, type TargetReading } from '../flight/forecast'
import { drawLeadPoints, LabelLayout, leadPoints, projectLeads } from './targetLabels'
import type { Config } from '../types'

function setup(config: Config) {
  const { rocket } = config
  const group = new T.Group()
  const body = createRocket(rocket)
  const rings = createCenterRings(body, rocket)
  // The model's +Z is the side with the livery, facing the pilot's right.
  body.rotation.y = Math.PI / 2
  const launch = createLauncher(rocket, config.launcher, config.railLength)
  const flame = createExhaust(rocket)
  const windsock = createWindsock(config)
  const main = createChute(config.main.diameter, false)
  const drogue = createChute(config.drogue.diameter, true)
  const craft = new T.Group()
  craft.add(body, flame.group, main, drogue)
  group.add(launch.group, craft, windsock)
  const peak = config.motor.curve.reduce((max, [, force]) => Math.max(max, force), 0.1)
  return { group, craft, launch, main, drogue, body, rings, flame, peak, windsock }
}

export function createScene(
  node: HTMLDivElement,
  firstPerson: HTMLCanvasElement,
  reportHeading: (heading: number) => void,
  reportLaunch: (projection: LaunchProjection | null) => void,
) {
  const backdrop = document.createElement('canvas')
  const ctx = backdrop.getContext('2d')!
  const canvas = document.createElement('canvas')
  const scene = new T.Scene()
  const rig = new CameraRig()
  const nose = new CameraRig()
  const noseView: View = { ...defaultView, camera: 'Nose' }
  const inset = firstPerson.getContext('2d')!
  let renderer: T.WebGLRenderer | undefined
  try {
    const context = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
    })
    if (context) renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true })
  } catch {
    /* The viewport displays the WebGL requirement and keeps the map available. */
  }
  if (!renderer) return { webgl: false, draw() {}, dispose() {} }
  const webgl = renderer
  node.append(canvas, backdrop)
  const sun = new T.DirectionalLight('#fff9ed', 2.3)
  sun.position.set(4, 5, 4)
  scene.add(sun, new T.HemisphereLight('#ffffff', '#a4b1cc', 2))
  let balloons: ReturnType<typeof createBalloons> | undefined
  let targets: Recorder['run']['targets'] | undefined
  const world = createWorld()
  scene.add(world.group)
  scene.fog = world.fog
  let model: ReturnType<typeof setup> | undefined
  let config: Config | undefined
  let recording: Recorder['run'] | undefined
  let width = 0,
    height = 0,
    insetWidth = 0,
    insetHeight = 0,
    renderHeight = 0,
    lastTime = -1,
    lastCommand = '',
    lastForecast: Forecast | undefined,
    lastReadings: readonly TargetReading[] | undefined,
    lastView: View | undefined
  function draw(rec: Recorder, view: View, orbiting: boolean) {
    const w = node.clientWidth,
      h = node.clientHeight
    if (!w || !h) return
    // Render the extra strip behind the HUD without moving the center of
    // the usable view or the 2D overlays projected into it.
    const fullHeight = canvas.clientHeight
    const iw = firstPerson.clientWidth
    const ih = firstPerson.clientHeight
    const insetResized = iw !== insetWidth || ih !== insetHeight
    const resized = w !== width || h !== height || fullHeight !== renderHeight
    if (resized) {
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio))
      width = w
      height = h
      backdrop.width = w * dpr
      backdrop.height = h * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      webgl.setPixelRatio(dpr)
      renderHeight = fullHeight
      webgl.setSize(w, fullHeight, false)
    }
    const { frame, run } = rec
    const targetsChanged = targets !== run.targets
    const changed = config !== run.config
    // Adjusting launch angles should only rotate the pivot and turntable.
    const rebuild =
      !config ||
      config.rocket !== run.config.rocket ||
      config.launcher !== run.config.launcher ||
      config.railLength !== run.config.railLength ||
      config.windSpeed !== run.config.windSpeed ||
      config.windAzimuth !== run.config.windAzimuth ||
      config.motor !== run.config.motor ||
      config.main.diameter !== run.config.main.diameter ||
      config.drogue.diameter !== run.config.drogue.diameter
    if (rebuild || !model) {
      if (model) {
        scene.remove(model.group)
        disposeObject(model.group)
      }
      model = setup(run.config)
      scene.add(model.group)
    }
    config = run.config
    const { rocket } = config
    // Older replays use the tail as their origin instead of terrain level.
    const platform = run.physicsVersion < 4 ? model.launch.height : 0
    if (changed || recording !== run) {
      model.launch.group.position.y = model.windsock.position.y = -platform
      model.launch.setAngles?.(config.elevation, config.azimuth)
    }
    const cmd = rec.controls
    const paths = forecast(rec, view)
    const readings = targetReadings(rec)
    // Ignition can hide the hinge guides before the flight clock advances.
    const signature = [rec.started, cmd.pitch, cmd.yaw, cmd.roll].join()
    if (
      recording === run &&
      !changed &&
      !targetsChanged &&
      !resized &&
      !insetResized &&
      lastView === view &&
      lastForecast === paths &&
      lastReadings === readings &&
      lastTime === frame.time &&
      lastCommand === signature
    )
      return
    const refreshInset =
      insetResized ||
      resized ||
      lastReadings !== readings ||
      lastView?.showLeadPoints !== view.showLeadPoints ||
      lastView?.showWind !== view.showWind
    insetWidth = iw
    insetHeight = ih
    recording = run
    lastForecast = paths
    lastReadings = readings
    lastCommand = signature
    lastTime = frame.time
    lastView = view
    const leads = view.showLeadPoints ? leadPoints(readings, frame.time) : []
    rig.update(rec, view, w, h, platform, paths, leads)
    reportHeading(viewHeading(rig.camera))
    if (targetsChanged || !balloons) {
      targets = run.targets
      if (balloons) {
        scene.remove(balloons.group)
        disposeObject(balloons.group)
      }
      balloons = createBalloons(run.targets)
      scene.add(balloons.group)
    }
    balloons.update(frame.time, run.contacts)
    model.windsock.visible = config.ground && view.showWind && config.launcher !== 'air'
    const { craft, body, flame, main, drogue, launch } = model
    if (iw && ih && refreshInset) {
      // Use the same WebGL context and a small viewport. Copy the nose view
      // before the main camera clears the buffer, then reuse it during orbits.
      nose.update(rec, noseView, iw, ih, platform)
      world.update(nose.camera, platform, nose.span, config.siteEast, config.siteNorth, config.ground)
      craft.visible = launch.group.visible = false
      webgl.setViewport(0, 0, iw, ih)
      webgl.setScissor(0, 0, iw, ih)
      webgl.setScissorTest(true)
      webgl.render(scene, nose.camera)
      webgl.setScissorTest(false)
      webgl.setViewport(0, 0, w, fullHeight)
      const dpr = webgl.getPixelRatio()
      const pw = Math.round(iw * dpr)
      const ph = Math.round(ih * dpr)
      if (firstPerson.width !== pw || firstPerson.height !== ph) {
        firstPerson.width = pw
        firstPerson.height = ph
      }
      inset.setTransform(1, 0, 0, 1, 0, 0)
      inset.drawImage(canvas, 0, canvas.height - ph, pw, ph, 0, 0, pw, ph)
      inset.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawFirstPersonScale(inset, nose, orientation(frame, config.azimuth))
      const layout = new LabelLayout(iw, ih)
      drawLeadPoints(
        inset,
        layout,
        projectLeads(layout, leads, (p) => nose.project(p), true),
      )
    }
    world.update(rig.camera, platform, rig.span, config.siteEast, config.siteNorth, config.ground)
    const layout = new LabelLayout(w, h)
    // Keep balloon and distance labels clear of the floating nose camera.
    const panel = firstPerson.parentElement
    if (panel && readings.length && panel.offsetWidth) {
      const rx = panel.offsetWidth / 2
      const ry = panel.offsetHeight / 2
      layout.occupied.push({ x: panel.offsetLeft + rx, y: panel.offsetTop + ry, rx, ry })
    }
    drawWorldOverlay(ctx, rig, rec, view, paths, readings, leads, layout)
    const marks = view.camera === 'Nose' ? [] : centerMarks(config, frame, view)
    model.rings(marks)
    if (!mounted(view.camera)) drawCenterLabels(ctx, rig, layout, rocket, frame, marks)
    launch.group.visible =
      config.launcher !== 'air' && rig.span < rocket.length * 95 && !mounted(view.camera)
    if (!rec.started && !orbiting) {
      reportLaunch(launch.group.visible && launch.mount ? projectLauncher(rig, launch.mount) : null)
    }
    craft.visible = view.camera !== 'Nose'
    craft.position.copy(frame.position)
    craft.scale.setScalar(rig.scale)
    craft.quaternion.copy(rocketPose(frame, config.azimuth).quaternion)
    setDeflections(body, config, cmd, frame, !rec.started && view.showHinges)
    flame.group.visible = frame.thrust > 0
    if (flame.group.visible) flame.update(sampleTime(frame), frame.thrust / model.peak)
    for (const chute of [main, drogue]) {
      chute.visible = chute === main ? frame.main : frame.drogue && !frame.main
      chute.position.y = rocket.length
      if (chute.visible) {
        setChuteOrientation(chute, craft, frame, run.physicsVersion)
        const fill =
          run.physicsVersion >= 7
            ? canopyFill(frame, sampleTime(frame))
            : Math.min(1, 0.08 + (frame.time - (frame.deployedAt ?? 0)) * 3)
        chute.visible = fill > 0
        chute.scale.setScalar(fill)
      }
    }
    rig.camera.setViewOffset(w, h, 0, rig.offsetY, w, fullHeight)
    webgl.render(scene, rig.camera)
    rig.camera.clearViewOffset()
  }
  return {
    draw,
    webgl: true,
    dispose() {
      if (model) disposeObject(model.group)
      if (balloons) disposeObject(balloons.group)
      world.dispose()
      webgl.dispose()
      canvas.remove()
      backdrop.remove()
    },
  }
}
