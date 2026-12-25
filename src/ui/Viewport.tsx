import { sampleWind } from '../physics/wind'
import { sampleTime, ended, rotationLimit } from '../physics/clock'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  ArrowUp,
  Camera,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Map as MapIcon,
  Lock,
  LockOpen,
  PartyPopper,
  Maximize,
  Maximize2,
  Minimize,
  Minimize2,
  Minus,
  Plus,
  Wind,
} from 'lucide-react'
import { compass, clock } from '../flight/models'
import type { Frame } from '../types'
import { extendForecast } from '../flight/forecast'
import { canDeploy } from '../physics/recovery'
import type { Recorder } from '../flight/recorder'
import {
  cameras,
  mounted,
  selectCamera,
  defaultView,
  launchView,
  type CameraMode,
  type View,
} from '../scene/camera'
import { createScene } from '../scene/renderer'
import { FieldMap } from './FieldMap'
import { orientation } from '../scene/orientation'
import { AngleReadouts, AttitudeCue, Instruments } from './Instruments'
import { Manual } from './Manual'
import { PredictionControls } from './PredictionControls'
import { Parachute } from './Fields'
import { ViewCompass } from './ViewCompass'
import { LaunchControls, placeLaunchControls, type Aim, type LaunchLayout } from './LaunchControls'
import './firstPerson.css'

interface Props {
  aim: Aim
  site: () => void
  rec: Recorder
  reset: () => void
  view: View
  change: (patch: Partial<View>) => void
  expanded: boolean
  expand: () => void
  update: () => void
}

function FlightControls({ rec }: { rec: Recorder }) {
  const {
    frame,
    run: { config: c },
  } = rec
  if (!rec.started || rec.reviewing || rec.complete) return null
  return (
    <>
      {canDeploy(c, frame, 'main') && (
        <div className="deploy">
          {canDeploy(c, frame, 'drogue') && (
            <button
              className="glass"
              disabled={frame.onGuide || !rec.playing}
              onClick={() => {
                rec.input.drogue = true
              }}
            >
              <Parachute />
              Drogue
            </button>
          )}
          <button
            className="glass"
            disabled={frame.onGuide || !rec.playing}
            onClick={() => {
              rec.input.main = true
            }}
          >
            <Parachute />
            Deploy main
          </button>
        </div>
      )}
    </>
  )
}

function FlightState({ phase, frame, started }: { phase: string; frame: Frame; started: boolean }) {
  let lost = 0
  let stalled = 0
  let overloaded = 0
  for (const fin of Object.values(frame.finFlow ?? {})) {
    if (fin.detached) lost++
    else {
      if (fin.stalled) stalled++
      if (fin.overload) overloaded++
    }
  }
  const warnings: string[] = []
  if (frame.mainTorn) warnings.push('Main torn')
  if (frame.drogueTorn) warnings.push('Drogue torn')
  if (lost) warnings.push(lost === 1 ? '1 fin lost' : lost + ' fins lost')
  if (stalled) warnings.push(stalled === 1 ? 'Fin stall' : stalled + ' fins stalled')
  if (overloaded) warnings.push('Fin overload')
  const summary = warnings.join(' · ')
  return (
    <div className="state glass" title={summary || undefined}>
      {!summary && <i className={started ? 'active' : ''} />}
      <span>
        <span>{phase}</span>
        {summary && (
          <span className="flightWarning" role="status" aria-label={summary}>
            {warnings[0]}
            {warnings.length > 1 && ' +' + (warnings.length - 1)}
          </span>
        )}
      </span>
    </div>
  )
}

export function Viewport({ aim, site, rec, reset, view, change, expanded, expand, update }: Props) {
  const surface = useRef<HTMLDivElement>(null)
  const firstPerson = useRef<HTMLCanvasElement>(null)
  const latest = useRef(view)
  latest.current = view
  const drag = useRef<{ x: number; y: number; a: number; t: number; preview?: View } | null>(null)
  const [noWebGL, setNoWebGL] = useState(false)
  const heading = useRef<(value: number) => void>(null)
  const [launchLayout, setLaunchLayout] = useState<LaunchLayout | null>(null)
  // Check on entering the pad or launching, never on each orbit drag.
  useLayoutEffect(() => {
    const { clientWidth, clientHeight } = surface.current!
    drag.current = null
    const aligned = launchView(view, rec, clientWidth, clientHeight)
    if (aligned !== view) change(aligned)
  }, [rec.started, rec.run.config.elevation, view.camera])
  useEffect(() => {
    const node = surface.current!
    const engine = createScene(
      node,
      firstPerson.current!,
      (value) => heading.current?.(value),
      (projection) => {
        setLaunchLayout(projection && placeLaunchControls(node.parentElement!, projection))
      },
    )
    setNoWebGL(!engine.webgl)
    let id = 0,
      last = performance.now()
    function animate(now: number) {
      const dt = Math.min((now - last) * 0.001, 0.25)
      last = now
      const advanced = rec.tick(dt)
      const extended =
        (latest.current.showPrediction || rec.run.targets.length > 0) && extendForecast(rec)
      if (advanced || extended) update()
      // Use the latest pointer sample once per display frame. draw() skips
      // unchanged views, so a stationary camera doesn't redraw the scene.
      const preview = drag.current?.preview
      engine.draw(rec, preview ?? latest.current, !!preview)
      id = requestAnimationFrame(animate)
    }
    id = requestAnimationFrame(animate)
    return () => {
      cancelAnimationFrame(id)
      engine.dispose()
    }
  }, [rec, update])
  const onboard = mounted(view.camera)
  const locked = onboard && !view.freeLook
  const fpvToggle = view.showFirstPerson ? 'Collapse first-person view' : 'Show first-person view'
  const fpvSize = view.largeFirstPerson ? 'Reduce first-person view' : 'Enlarge first-person view'
  function zoom(factor: number) {
    change({ zoom: Math.max(onboard ? 0.75 : 0.05, Math.min(view.zoom * factor, onboard ? 2.4 : 6)) })
  }
  function orbit(e: PointerEvent) {
    if (!drag.current || locked || !e.isPrimary) return
    const { x, y, a, t } = drag.current
    if (!drag.current.preview && Math.abs(e.clientX - x) + Math.abs(e.clientY - y) < 3) return
    if (!drag.current.preview) setLaunchLayout(null)
    const rotation = onboard
      ? {
          lookX: Math.max(-Math.PI, Math.min(Math.PI, a + (x - e.clientX) * 0.007)),
          lookY: Math.min(1.45, Math.max(-1.45, t + (e.clientY - y) * 0.007)),
        }
      : {
          orbit: a + (x - e.clientX) * 0.008,
          tilt: Math.max(-0.15, Math.min(1.54, t + (e.clientY - y) * 0.006)),
        }
    drag.current.preview = { ...view, ...rotation }
  }
  function endOrbit() {
    const preview = drag.current?.preview
    drag.current = null
    if (!preview) return
    // Only commit the final orientation to the app and the session cache.
    change(
      onboard
        ? { lookX: preview.lookX, lookY: preview.lookY }
        : { orbit: preview.orbit, tilt: preview.tilt },
    )
  }
  const {
    frame,
    run: { config: c },
  } = rec
  const angles = orientation(frame, c.azimuth)
  const popped = rec.run.targets.flatMap((target, i) => {
    const hit = rec.run.contacts.get(target.id)
    return hit && hit.index <= rec.index ? [{ ...hit, number: i + 1 }] : []
  })
  const recent = popped.filter((hit) => frame.time - hit.time < 1.25)
  const phase = rec.reviewing
    ? 'Replay'
    : rec.complete
      ? ended(frame)
        ? frame.phase
        : 'Time limit'
      : rec.started && !rec.playing
        ? 'Paused'
        : frame.phase
  return (
    <div className="viewport">
      <div
        className={locked ? 'surface' : 'surface orbit'}
        ref={surface}
        role="img"
        aria-label={view.camera + ' view of ' + c.rocket.name + ' in the launch field'}
        onPointerDown={(e) => {
          if (locked || !e.isPrimary || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            a: onboard ? view.lookX : view.orbit,
            t: onboard ? view.lookY : view.tilt,
          }
        }}
        onPointerMove={orbit}
        onLostPointerCapture={endOrbit}
        onWheel={(e) => {
          if (!locked) zoom(e.deltaY < 0 ? 1.09 : 1 / 1.09)
        }}
      />
      <ViewCompass ref={heading} />
      <div className="overlayTop">
        <FlightState phase={phase} frame={frame} started={rec.started} />
        <div className="viewTools">
          {onboard && (
            <button
              className="mountLock glass"
              aria-label={locked ? 'Unlock camera' : 'Lock camera'}
              title={locked ? 'Unlock camera to look around' : 'Recenter and lock to rocket'}
              onClick={() => {
                drag.current = null
                change({ freeLook: locked, lookX: 0, lookY: 0 })
              }}
            >
              {locked ? <Lock /> : <LockOpen />}
              <span>{locked ? 'Locked' : 'Free look'}</span>
            </button>
          )}
          <div className="camera glass" title="Change camera (C)">
            <Camera />
            <span>{view.camera}</span>
            <ChevronDown />
            <select
              aria-label="Camera"
              value={view.camera}
              onChange={(e) => {
                change(selectCamera(e.target.value as CameraMode))
                e.target.blur()
              }}
            >
              {cameras.map((mode) => (
                <option key={mode} value={mode}>
                  {mode === 'Chase' ? 'Chase · tail' : mode === 'Nose' ? 'Nose · first person' : mode}
                </option>
              ))}
            </select>
          </div>
          <button
            className="expand glass"
            title={expanded ? 'Exit full view' : 'Full view'}
            aria-label={expanded ? 'Exit full view' : 'Full view'}
            onClick={expand}
          >
            {expanded ? <Minimize /> : <Maximize />}
          </button>
        </div>
      </div>
      {!rec.started && (launchLayout || onboard || c.launcher === 'air') && (
        <LaunchControls
          config={c}
          aim={aim}
          layout={onboard || c.launcher === 'air' ? null : launchLayout}
        />
      )}
      <AttitudeCue angles={angles} frame={frame} />
      {onboard && <Instruments frame={frame} azimuth={c.azimuth} angles={angles} free={view.freeLook} />}
      <div
        className="firstPerson"
        hidden={noWebGL || (view.camera === 'Nose' && locked)}
        data-open={view.showFirstPerson}
        data-large={view.largeFirstPerson}
      >
        <canvas ref={firstPerson} />
        <span className="fpvTitle">
          <i />
          FPV
        </span>
        {view.showFirstPerson && (
          <>
            <span className="fpvFlight">
              ALT <b>{Math.round(frame.position.y)} m</b>
              SPD <b>{Math.round(frame.speed)} m/s</b>
            </span>
            <span className="fpvAngles">
              <AngleReadouts frame={frame} azimuth={c.azimuth} compact />
            </span>
          </>
        )}
        <button
          className="fpvToggle"
          type="button"
          aria-expanded={view.showFirstPerson}
          aria-label={fpvToggle}
          title={fpvToggle}
          onClick={() => change({ showFirstPerson: !view.showFirstPerson })}
        >
          {view.showFirstPerson ? <ChevronUp /> : <ChevronDown />}
        </button>
        {view.showFirstPerson && (
          <button
            className="fpvSize"
            type="button"
            aria-label={fpvSize}
            title={fpvSize}
            onClick={() => change({ largeFirstPerson: !view.largeFirstPerson })}
          >
            {view.largeFirstPerson ? <Minimize2 /> : <Maximize2 />}
          </button>
        )}
      </div>
      {!onboard && <div className="orbitHint">Drag to orbit</div>}
      {noWebGL && (
        <div className="sceneNotice glass" role="alert">
          The flight view needs WebGL 2. Enable hardware acceleration or try another browser.
        </div>
      )}
      {!!recent.length && (
        <div className="popNotice glass" role="status">
          <PartyPopper />
          {recent.length === 1
            ? 'Balloon ' + recent[0].number + ' popped'
            : recent.length + ' balloons popped'}
        </div>
      )}
      <button
        className="wind glass"
        title={rec.started ? 'Wind during this recording' : 'Set launch point and wind'}
        onClick={rec.started ? undefined : site}
        aria-disabled={rec.started}
      >
        <Wind />
        {sampleWind(c, frame, rec.run.physicsVersion).toFixed(1)} m/s {compass(c.windAzimuth)}
        <ArrowUp style={{ transform: 'rotate(' + c.windAzimuth + 'deg)' }} />
      </button>
      {rec.complete && !rec.reviewing && (
        <div className="touchdown glass">
          <b>
            {frame.phase === rotationLimit
              ? 'Rotation unresolved'
              : rec.frame.onPad
                ? 'Flight ended'
                : rec.frame.landed
                  ? 'Touchdown'
                  : 'Time limit'}
          </b>
          <span>{clock(sampleTime(frame))}</span>
          <span>Range {Math.hypot(frame.position.x, frame.position.z).toFixed(1)} m</span>
          {!!popped.length && (
            <span>
              Balloons popped {popped.length} / {rec.run.targets.length}
            </span>
          )}
          <button onClick={reset}>New flight</button>
        </div>
      )}
      <div className="zoomTools">
        <PredictionControls view={view} change={change} />
        <button
          className="glass"
          aria-label="Field map"
          title="Toggle field map"
          aria-pressed={view.showMap}
          onClick={() => change({ showMap: !view.showMap })}
        >
          <MapIcon />
        </button>
        <div className="glass">
          <button title="Zoom in" aria-label="Zoom in" onClick={() => zoom(1.25)}>
            <Plus />
          </button>
          <button title="Zoom out" aria-label="Zoom out" onClick={() => zoom(0.8)}>
            <Minus />
          </button>
        </div>
        <button
          className="glass"
          aria-label="Recenter view"
          title="Recenter view"
          onClick={() =>
            change({
              zoom: 1,
              freeLook: false,
              lookX: 0,
              lookY: 0,
              orbit: defaultView.orbit,
              tilt: defaultView.tilt,
            })
          }
        >
          <Crosshair />
        </button>
      </div>
      {view.showMap && <FieldMap pick={rec.started ? undefined : site} rec={rec} view={view} />}
      <Manual rec={rec} update={update} />
      <FlightControls rec={rec} />
    </div>
  )
}
