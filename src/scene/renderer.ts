import * as T from 'three'
import {
  createRocket,
  createLauncher,
  createChute,
  createExhaust,
  disposeObject,
  setDeflections,
} from '../vehicle'
import { rocketPose } from './orientation'
import { CameraRig, mounted, type View } from './camera'
import { viewHeading } from './viewHeading'
import { projectLauncher, type LaunchProjection } from './launchProjection'
import { drawWorldOverlay } from './sky'
import { createBalloons } from './balloons'
import { createWorld } from './world'
import { createWindsock } from './windsock'
import type { Recorder } from '../flight/recorder'
import { forecast, type Forecast } from '../flight/forecast'
import type { Config } from '../types'

function setup(config: Config) {
  const { rocket } = config
  const group = new T.Group()
  const body = createRocket(rocket)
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
  return { group, craft, launch, main, drogue, body, flame, peak, windsock }
}

export function createScene(
  node: HTMLDivElement,
  reportHeading: (heading: number) => void,
  reportLaunch: (projection: LaunchProjection | null) => void,
) {
  const backdrop = document.createElement('canvas')
  const ctx = backdrop.getContext('2d')!
  const canvas = document.createElement('canvas')
  const scene = new T.Scene()
  const rig = new CameraRig()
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
    renderHeight = 0,
    lastTime = -1,
    lastCommand = '',
    lastForecast: Forecast | undefined,
    lastView: View | undefined
  function draw(rec: Recorder, view: View, orbiting: boolean) {
    const w = node.clientWidth,
      h = node.clientHeight
    if (!w || !h) return
    // Render the extra strip behind the HUD without moving the center of
    // the usable view or the 2D overlays projected into it.
    const fullHeight = canvas.clientHeight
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
    const signature = [cmd.pitch, cmd.yaw, cmd.roll].join()
    if (
      recording === run &&
      !changed &&
      !targetsChanged &&
      !resized &&
      lastView === view &&
      lastForecast === paths &&
      lastTime === frame.time &&
      lastCommand === signature
    )
      return
    recording = run
    lastForecast = paths
    lastCommand = signature
    lastTime = frame.time
    lastView = view
    rig.update(rec, view, w, h, platform, paths)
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
    world.update(rig.camera, platform, rig.span, config.siteEast, config.siteNorth, config.ground)
    drawWorldOverlay(ctx, rig, rec, view, paths)
    model.windsock.visible = config.ground && view.showWind && config.launcher !== 'air'
    const { craft, body, flame, main, drogue, launch } = model
    launch.group.visible =
      config.launcher !== 'air' && rig.span < rocket.length * 95 && !mounted(view.camera)
    if (!rec.started && !orbiting) {
      reportLaunch(launch.group.visible && launch.mount ? projectLauncher(rig, launch.mount) : null)
    }
    craft.visible = view.camera !== 'Nose'
    craft.position.copy(frame.position)
    craft.scale.setScalar(rig.scale)
    craft.quaternion.copy(rocketPose(frame, config.azimuth).quaternion)
    setDeflections(
      body,
      config.control === 'off' || frame.onGuide ? [] : config.finIds,
      cmd,
      config.finLimit,
    )
    flame.group.visible = frame.thrust > 0
    if (flame.group.visible) flame.update(frame.time, frame.thrust / model.peak)
    for (const chute of [main, drogue]) {
      chute.visible = chute === main ? frame.main : frame.drogue && !frame.main
      chute.position.y = rocket.length
      if (chute.visible) {
        chute.quaternion.copy(craft.quaternion).invert()
        chute.scale.setScalar(Math.min(1, 0.08 + (frame.time - (frame.deployedAt ?? 0)) * 3))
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
