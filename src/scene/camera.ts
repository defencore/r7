import * as T from 'three'
import { rocketPose } from './orientation.ts'
import type { Recorder } from '../flight/recorder'
import type { Forecast } from '../flight/forecast'
import type { LeadPoint } from './targetLabels'

export type CameraMode = 'Follow' | 'Trajectory' | 'Close-up' | 'Chase' | 'Nose'
export interface View {
  camera: CameraMode
  zoom: number
  orbit: number
  tilt: number
  freeLook: boolean
  lookX: number
  lookY: number
  showMap: boolean
  showFirstPerson: boolean
  largeFirstPerson: boolean
  showTrail: boolean
  showPrediction: boolean
  showTargetPaths: boolean
  showLeadPoints: boolean
  showGuide: boolean
  showWind: boolean
  showCG: boolean
  showCP: boolean
  showHinges: boolean
}

export const defaultView: View = {
  camera: 'Follow',
  zoom: 1,
  orbit: -0.32,
  tilt: -0.15,
  freeLook: false,
  lookX: 0,
  lookY: 0,
  showMap: false,
  showFirstPerson: false,
  largeFirstPerson: false,
  showGuide: false,
  showTrail: false,
  showPrediction: false,
  showTargetPaths: false,
  showLeadPoints: false,
  showWind: false,
  showCG: true,
  showCP: true,
  showHinges: true,
}
// Restore known settings only. A saved free-look offset must never rotate a
// newly mounted camera, including sessions from before the camera lock.
export function restoreView(saved?: Partial<View>): View {
  const view = { ...defaultView }
  for (const key of Object.keys(view) as (keyof View)[]) {
    if (saved && typeof saved[key] === typeof view[key]) Object.assign(view, { [key]: saved[key] })
  }
  return { ...view, freeLook: false, lookX: 0, lookY: 0 }
}

export const vec = (v: T.Vector3Like) => new T.Vector3(v.x, v.y, v.z)
export const up = new T.Vector3(0, 1, 0)
const { clamp, degToRad } = T.MathUtils

export const cameras: CameraMode[] = ['Follow', 'Chase', 'Nose', 'Trajectory', 'Close-up']
export function selectCamera(camera: CameraMode): Partial<View> {
  return {
    camera,
    zoom: 1,
    freeLook: false,
    lookX: 0,
    lookY: 0,
  }
}

export const mounted = (camera: CameraMode) => camera === 'Chase' || camera === 'Nose'

// Only normalize the view at a fresh launch. Replay and resume must keep the
// exact camera angle the user chose, including a view from above the nose.
export function launchView(view: View, rec: Recorder, width: number, height: number): View {
  if (rec.run.frames.length > 1 || !width || !height) return view
  if (mounted(view.camera)) {
    return view.freeLook || view.lookX || view.lookY
      ? { ...view, freeLook: false, lookX: 0, lookY: 0 }
      : view
  }
  // Use the actual perspective and pad framing, including the offset rail.
  const rig = new CameraRig()
  const { rocket } = rec.run.config
  rig.update(rec, view, width, height, 0)
  const { position, direction } = rec.frame
  const length = rocket.length * rig.scale
  const tail = rig.project(position)
  const nose = rig.project(vec(position).addScaledVector(vec(direction), length))
  const projected = Math.hypot(nose.x - tail.x, nose.y - tail.y)
  if (
    (rec.run.config.elevation > 0 && nose.y >= tail.y) ||
    projected < (0.15 * length * height) / rig.span
  ) {
    return {
      ...view,
      orbit: defaultView.orbit,
      tilt: rec.run.config.elevation < 15 ? 0 : defaultView.tilt,
    }
  }
  return view
}

export class CameraRig {
  readonly camera = new T.PerspectiveCamera(39, 1, 0.001, 100000)
  span = 1
  width = 1
  height = 1
  scale = 1
  offsetY = 0
  project(v: T.Vector3Like) {
    const ndc = vec(v).project(this.camera)
    return {
      x: ((1 + ndc.x) * this.width) / 2,
      y: ((1 - ndc.y) * this.height) / 2,
      visible: Math.abs(ndc.z) < 1,
    }
  }
  update(
    rec: Recorder,
    view: View,
    w: number,
    h: number,
    platform: number,
    paths?: Forecast,
    leads: LeadPoint[] = [],
  ) {
    this.width = w
    this.height = h
    const { run, frame } = rec
    const { config, frames } = run
    const length = config.rocket.length
    const start = frames[0]
    const air = config.launcher === 'air'
    const aspect = w / h
    const angle = Math.PI / 2 - degToRad(config.azimuth) + view.orbit
    const inclination = view.tilt
    const rail = start.onGuide ? config.railLength : 0
    const rigLength = Math.max(rail, length)
    // Allow clearance for the feet and the compass in the usable view.
    // On phones the wind and map controls also occupy the lower corners.
    const compact = w < 560
    const floor = compact ? 0.245 : 0.36
    const mountHeight = air ? 0 : start.position.y + platform
    const padSpan = Math.max(
      length * 1.9,
      (rigLength + mountHeight) * (compact ? 1.67 : 1.4),
      ((rigLength * Math.cos(degToRad(config.elevation)) + 0.64 * length) / aspect) * 1.34,
    )
    const padFocus = vec(start.position).addScaledVector(vec(start.direction), 0.45 * rigLength)
    if (!air) padFocus.y = padSpan * floor - platform
    const p = vec(frame.position)
    const camera = this.camera
    camera.aspect = aspect
    this.offsetY = 0
    camera.zoom = 1
    if (camera.view?.enabled) camera.clearViewOffset()
    if (mounted(view.camera)) {
      const { quaternion } = rocketPose(frame, config.azimuth)
      const chase = view.camera === 'Chase'
      camera.fov = clamp((chase ? 60 : 82) / view.zoom, 25, 110)
      // Work entirely in body coordinates. The mount is a constant transform
      // even if the flight crosses vertical or the replay jumps backwards.
      // Offset vertically without pitching the camera. Both mounts point
      // exactly forward. Keep the nozzle at 78% screen height when zooming.
      const distance = 0.86
      const height = distance * 0.56 * Math.tan(degToRad(camera.fov / 2))
      const offset = chase ? new T.Vector3(0, -distance, height) : new T.Vector3(0, 1.01, 0)
      if (view.freeLook) {
        const look = new T.Quaternion().setFromEuler(new T.Euler(view.lookY, 0, view.lookX, 'ZXY'))
        if (chase) {
          const pivot = new T.Vector3(0, 0.45, 0)
          offset.sub(pivot).applyQuaternion(look).add(pivot)
        }
        camera.quaternion.copy(quaternion).multiply(look)
      } else camera.quaternion.copy(quaternion)
      camera.position.copy(offset).multiplyScalar(length).applyQuaternion(quaternion).add(p)
      // Three cameras look along -Z. The rocket points along +Y with +Z up.
      camera.rotateX(Math.PI / 2)
      camera.near = Math.max(0.001, length * 0.005)
      camera.far = 30000
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld(true)
      this.span = 2.2 * length
      this.scale = 1
      return
    }
    camera.fov = 39
    camera.up.copy(up)
    const moved = p.distanceTo(start.position)
    const mix = clamp(moved / (length * 2.8), 0, 1)
    const canopy = frame.main ? config.main.diameter : frame.drogue ? config.drogue.diameter : 0
    const focus = p.clone().addScaledVector(vec(frame.direction), length * 0.42)
    if (canopy > 0) focus.y = p.y + length / 2 + canopy * 0.62
    let span = padSpan
    const predicted =
      leads.length > 0 || (paths && (paths.rocket.length > 1 || paths.balloons.length > 0))
    if (
      view.camera === 'Trajectory' &&
      (frames.length > 1 || config.control === 'waypoints' || predicted)
    ) {
      // Include the recorded future during replay, even when parked at t=0.
      const bounds = new T.Box3().expandByPoint(new T.Vector3(0, -platform, 0))
      for (let i = 0; i < frames.length; i += Math.max(1, Math.floor(frames.length / 500))) {
        bounds.expandByPoint(vec(frames[i].position))
      }
      if (config.control === 'waypoints')
        for (const wp of config.waypoints) bounds.expandByPoint(vec(wp))
      if (paths) {
        const point = new T.Vector3()
        for (const v of paths.rocket) bounds.expandByPoint(point.copy(v))
        for (const balloon of paths.balloons)
          for (const v of balloon.points) bounds.expandByPoint(point.copy(v))
      }
      for (const point of leads) {
        bounds.expandByPoint(vec(point.position))
        bounds.expandByPoint(vec(point.reading.position))
      }
      bounds.expandByPoint(p).expandByPoint(vec(rec.latest.position))
      const size = bounds.getSize(new T.Vector3())
      const across = Math.hypot(size.x, size.z)
      span = Math.max(padSpan, 1.56 * (size.y + length), (1.6 * across) / aspect, across * 0.85)
      bounds.getCenter(focus)
      if (config.ground) focus.y = Math.max(0.31 * span, size.y * 0.52) - platform
    } else {
      span +=
        view.camera === 'Close-up'
          ? 0
          : Math.min(11 * length, 0.66 * moved) + Math.min(22 * length, moved * 0.065)
      span = Math.max(span, (canopy * 2.35 + length) * 1.45, (canopy * 1.8) / aspect)
      focus.lerp(padFocus, 1 - mix)
      if (!air && config.ground) focus.y = Math.max(focus.y, floor * span - platform)
    }
    if (view.camera === 'Follow')
      span += Math.min(340, Math.max(0, Math.abs(p.y - start.position.y) - 4) * 1.25)
    span /= view.zoom
    this.span = span
    // Keep true dimensions through launch. Ease the distant-flight marker
    // in only once the tail has cleared the rail or tube.
    const factor = view.camera === 'Trajectory' ? 0.04 : 0.132
    const free = frame.onGuide ? 0 : clamp((moved - rail) / (length * 3), 0, 1)
    this.scale = 1 + free * Math.max(0, (span / length) * factor - 1)
    if (config.ground && view.camera !== 'Trajectory' && !air && view.zoom <= 1) {
      focus.y = Math.max(focus.y, floor * span - platform)
    }
    // Let Close-up inspect the dials instead of cropping the whole mount
    // out at 2x. Ease back to normal tracking as the rocket leaves the pad.
    if (view.camera === 'Close-up' && !air && view.zoom > 1) {
      focus.lerp(start.position, T.MathUtils.smoothstep(view.zoom, 1, 2) * (1 - mix))
    }
    const distance = span / (2 * Math.tan(degToRad(camera.fov / 2)))
    // Keep enough depth precision for the fine layers of the two dials.
    // Scale the clipping distance with orbit radius, including close zoom.
    camera.near = Math.max(0.0001, distance / 96)
    camera.far = Math.max(30000, distance * 120)
    camera.position
      .copy(focus)
      .addScaledVector(
        new T.Vector3(
          Math.sin(angle) * Math.cos(inclination),
          Math.sin(inclination),
          Math.cos(angle) * Math.cos(inclination),
        ),
        distance,
      )
    if (config.ground) camera.position.y = Math.max(camera.position.y, -platform + 0.02 * length)
    camera.lookAt(focus)
    if (view.camera === 'Trajectory' && predicted) {
      // Keep the forecast between the compass and the two lower overlays.
      // Shift the film gate, leaving the camera bearing and orbit unchanged.
      const steering = config.control !== 'off' && config.finIds.length && !frame.main && !frame.drogue
      const top = Math.min(h * 0.17, 67)
      const bottom = Math.min(h * 0.42, steering ? 210 : view.showMap ? 188 : 40)
      this.offsetY = (bottom - top) / 2
      camera.zoom = (h - top - bottom) / h
      camera.setViewOffset(w, h, 0, this.offsetY, w, h)
      this.span = span / camera.zoom
      if (span >= length * 95) this.scale = Math.max(1, (this.span * factor) / length)
    }
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld(true)
  }
}
