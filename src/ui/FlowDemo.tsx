import { useEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play, RotateCcw, StepForward } from 'lucide-react'
import type { Frame } from '../types'
import type { Recording } from '../flight/recorder'
import { sampleTime } from '../physics/clock'
import { width, height, type FlowMode } from '../scene/flowDemo'
import type { FlowRequest } from '../scene/flow.worker'
import { flowAngle, flowProfile } from '../scene/flowProfile'
import './flowDemo.css'

type Shape = 'Flight angle' | 'Axial' | 'Cylinder'
const scales = {
  Speed: ['Still', '2× inlet speed'],
  Pressure: ['Below inlet', 'Above inlet'],
  Vorticity: ['Clockwise', 'Counterclockwise'],
}

export function FlowDemo({ run, sample }: { run: Recording; sample: Frame }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const worker = useRef<Worker | null>(null)
  const profileId = useRef(0)
  const [running, setRunning] = useState(
    () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [mode, setMode] = useState<FlowMode>('Speed')
  const [shape, setShape] = useState<Shape>('Flight angle')
  const angle = shape === 'Flight angle' ? flowAngle(run.config, sample, run.physicsVersion) : 0
  const cylinder = shape === 'Cylinder'
  const mask = useMemo(
    () => (cylinder ? undefined : flowProfile(run.config, sample, angle ?? 0)),
    [run.config, sample, angle, cylinder],
  )
  const send = (message: FlowRequest) => worker.current?.postMessage(message)

  useEffect(() => {
    const el = canvas.current!
    const ctx = el.getContext('2d')
    if (!ctx || typeof Worker === 'undefined') {
      setFailed(true)
      return
    }
    const engine = new Worker(new URL('../scene/flow.worker.ts', import.meta.url), { type: 'module' })
    worker.current = engine
    engine.onmessage = ({ data }) => {
      if (profileId.current !== data.profileId) return
      ctx.putImageData(new ImageData(data.pixels, width, height), 0, 0)
      el.dataset.ticks = String(data.ticks)
      setReady(true)
    }
    engine.onerror = () => {
      engine.terminate()
      setFailed(true)
    }
    return () => {
      engine.terminate()
      worker.current = null
    }
  }, [])

  useEffect(() => {
    // A quick drag across the chart should only start the last snapshot.
    const id = ++profileId.current
    setReady(false)
    const timer = window.setTimeout(() => send({ type: 'profile', id, mask }), 70)
    return () => window.clearTimeout(timer)
  }, [mask])
  useEffect(() => send({ type: 'mode', mode }), [mode])
  useEffect(() => {
    let visible = false
    const sync = () => send({ type: 'run', value: running && visible && !document.hidden })
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    observer.observe(canvas.current!)
    document.addEventListener('visibilitychange', sync)
    if (!running) sync()
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [running])

  return (
    <section className="flowDemo" aria-label="2D flow demonstration">
      <div className="flowActions">
        <strong>
          2D flow · {width} × {height}
        </strong>
        <div className="flowMode" role="group" aria-label="Flow geometry">
          {(['Flight angle', 'Axial', 'Cylinder'] as const).map((choice) => (
            <button
              type="button"
              key={choice}
              aria-pressed={choice === shape}
              onClick={() => setShape(choice)}
            >
              {choice}
            </button>
          ))}
        </div>
      </div>
      <div className="flowCaption">
        <span>
          {cylinder
            ? 'Reference cylinder'
            : run.config.rocket.name + ' · ' + sampleTime(sample).toFixed(2) + ' s'}
        </span>
        <span>
          {!cylinder &&
            (angle === null ? 'Axial reference · ' : ((angle * 180) / Math.PI).toFixed(1) + '° · ')}
          Flow →
        </span>
      </div>
      <canvas
        ref={canvas}
        width={width}
        height={height}
        role="img"
        aria-busy={!ready && !failed}
        aria-label={
          mode +
          ' around ' +
          (cylinder ? 'a fixed cylinder' : run.config.rocket.name) +
          ', with flow from left to right'
        }
      />
      {failed && <p role="alert">The 2D flow preview is unavailable in this browser.</p>}
      <div className={'flowLegend ' + (mode === 'Speed' ? 'flowSpeed' : 'flowCurl')}>
        <span>{scales[mode][0]}</span>
        <i />
        <span>{scales[mode][1]}</span>
      </div>
      <div className="flowActions">
        <div className="flowMode" role="group" aria-label="Flow variable">
          {(['Speed', 'Pressure', 'Vorticity'] as const).map((choice) => (
            <button
              type="button"
              key={choice}
              aria-pressed={choice === mode}
              onClick={() => setMode(choice)}
            >
              {choice}
            </button>
          ))}
        </div>
        <div className="flowControls">
          <button
            type="button"
            className="outlined"
            onClick={() => setRunning(!running)}
            aria-label={running ? 'Pause flow' : 'Play flow'}
            disabled={!ready || failed}
          >
            {running ? <Pause /> : <Play />}
            {running ? 'Pause' : 'Play'}
          </button>
          <button
            type="button"
            className="outlined"
            disabled={!ready || failed}
            onClick={() => {
              setRunning(false)
              send({ type: 'run', value: false })
              send({ type: 'step' })
            }}
            aria-label="Step flow"
          >
            <StepForward />
            Step
          </button>
          <button
            type="button"
            className="outlined"
            disabled={!ready || failed}
            onClick={() => send({ type: 'reset' })}
            aria-label="Reset flow"
          >
            <RotateCcw />
            Reset
          </button>
        </div>
      </div>
      <p className="note">
        {cylinder
          ? 'A fixed cylinder provides a reference wake.'
          : shape === 'Axial'
            ? 'The selected model faces the flow head-on.'
            : 'The chart selects a snapshot. The side view uses the air-relative angle in the pitch plane, with axial flow on the launcher.'}{' '}
        This coarse 2D simulation uses a fixed inlet speed independent of flight speed. The colors are
        relative. It does not model shocks or change the flight.
      </p>
    </section>
  )
}
