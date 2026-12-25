import { sampleTime } from '../physics/clock'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { LocateFixed } from 'lucide-react'
import type { Recording } from '../flight/recorder'
import { chartScale, niceInterval } from '../flight/traces'
import type { Frame } from '../types'
import { staticPressureHpa } from '../flight/atmosphere'
import { cgOffsetMm, recordedRotation } from '../flight/motionReadings'
import { chartSeries } from '../flight/chartSeries'
import { DT } from '../physics'
import { FlightTimeline } from './FlightTimeline'
import './flightChart.css'

const metrics = {
  Altitude: { read: (f: Frame) => f.position.y, unit: 'm' },
  Speed: { read: (f: Frame) => f.speed, unit: 'm/s' },
  Airspeed: { read: (f: Frame) => f.airspeed, unit: 'm/s' },
  Mach: { read: (f: Frame) => f.air?.mach, unit: '' },
  Thrust: { read: (f: Frame) => f.thrust, unit: 'N' },
  Impulse: { read: (f: Frame) => f.impulse, unit: 'N·s' },
  'G-load': { read: (f: Frame) => f.g, unit: 'g' },
  'Lateral g': { read: (f: Frame) => f.lateralG, unit: 'g' },
  Pressure: {
    read: (f: Frame, _i: number, run: Recording) =>
      f.air
        ? f.air.pressure / 100
        : run.physicsVersion >= 4
          ? staticPressureHpa(run.config.siteAltitude + f.position.y)
          : undefined,
    unit: 'hPa',
  },
  Rotation: {
    read: (_f: Frame, i: number, run: Recording) =>
      recordedRotation(run.frames, i, run.config.azimuth).rotationSpeed,
    unit: '°/s',
  },
  'Roll rate': {
    read: (_f: Frame, i: number, run: Recording) =>
      recordedRotation(run.frames, i, run.config.azimuth).rollRate,
    unit: '°/s',
  },
  'CG offset': { read: cgOffsetMm, unit: 'mm' },
  'Max fin': { read: (f: Frame) => f.maxFinLoad, unit: 'N' },
}
export type Metric = keyof typeof metrics | 'Overview'
const hints: Partial<Record<Metric, string>> = {
  Overview: 'Altitude, speed and G-load on the same time axis',
  Altitude: 'Height of the tail relative to the field in current recordings',
  'G-load': 'Total accelerometer load including support on the launcher',
  'Lateral g': 'Magnitude perpendicular to the body axis at the start of each interval',
  'Max fin':
    'Largest steering force on one fin. Airflow can overload a fin even at 0 N of steering force.',
  Speed: 'Speed relative to the ground, including vertical motion',
  Airspeed: 'Speed relative to the surrounding air',
  Thrust: 'Mean motor thrust over the preceding interval',
  Pressure: 'Static air pressure at this height above sea level',
  Mach: 'Airspeed divided by the local speed of sound. The dashed line marks Mach 1.',
  'CG offset': 'Distance of the center of mass from the body axis',
  Rotation: 'Angular speed between consecutive recorded poses, including roll',
  'Roll rate': 'Signed change in accumulated roll per second. Peak uses the largest magnitude.',
  Impulse: 'Cumulative motor impulse since ignition',
}
type Props = {
  run: Recording
  time: number
  onSeek: (time: number) => void
  metric: Metric
  setMetric: (metric: Metric) => void
}
const top = 12,
  bottom = 110,
  height = 136
const trim = (n: number) => +n.toFixed(3)
const tickLabel = (n: number) =>
  Math.abs(n) >= 1e6
    ? trim(n / 1e6) + 'M'
    : Math.abs(n) >= 1000
      ? trim(n / 1000) + 'k'
      : +n.toPrecision(3)

function plot(
  run: Recording,
  width: number,
  metric: keyof typeof metrics,
  values: (number | undefined)[],
) {
  const pressure = metric === 'Pressure'
  const left = pressure ? 57 : 39
  const { frames, events } = run
  const last = frames.length - 1
  const duration = frames[last].time
  const right = width - 20
  const span = right - left
  const index = (t: number) => Math.max(0, Math.min(last, Math.round(t / DT)))

  const series = chartSeries(values, span, metric === 'Roll rate')
  const { ticks: yTicks, fraction } = chartScale(series.minimum, series.maximum, pressure)
  const xStep = Math.max(DT, niceInterval((duration || 1) / Math.floor(span / 50)))
  const xTicks = Array.from({ length: 1 + Math.floor(duration / xStep) }, (_, i) => i * xStep)
  const x = (t: number) => left + (span * t) / (duration || 1)
  const y = (v: number) => bottom - (bottom - top) * fraction(v)
  const point = (t: number) => {
    const i = index(t)
    const time = frames[i].time
    const value = values[i]
    return {
      seconds: sampleTime(frames[i]),
      x: x(time),
      y: value === undefined ? bottom : y(value),
      time,
      value,
    }
  }
  const lines = series.segments.map((indices) => {
    const path = indices.map((i) => trim(x(frames[i].time)) + ',' + trim(y(values[i]!)))
    // Give an isolated measurement a round point even without a neighbour.
    const line = 'M' + path.join(' L') + (path.length === 1 ? ' h0' : '')
    const baseline = pressure ? bottom : y(0)
    const area = line + ' V' + baseline + ' H' + x(frames[indices[0]].time) + ' Z'
    return { line, area }
  })
  const markers = events
    .map((event) => ({ ...point(event.time), label: event.label }))
    .filter((marker) => marker.value !== undefined)
  const peak = series.peak === undefined ? undefined : point(frames[series.peak].time)
  return { x, y, xTicks, yTicks, point, lines, markers, duration, left, right, span, peak }
}

export function FlightChart({ run, time, onSeek, metric, setMetric }: Props) {
  const extended = run.physicsVersion >= 10
  const choices = (['Overview', ...Object.keys(metrics)] as Metric[]).filter(
    (name) => extended || (name !== 'Mach' && name !== 'CG offset'),
  )
  return (
    <div className="flight-chart">
      <div className="flight-chart-header">
        <div role="group" aria-label="Flight chart metric" data-extended={extended}>
          {choices.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={metric === name}
              title={hints[name]}
              onClick={() => setMetric(name)}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      {metric === 'Overview' ? (
        <FlightTimeline key={run.id} run={run} time={time} seek={onSeek} detailed />
      ) : (
        <SingleChart run={run} time={time} onSeek={onSeek} metric={metric} />
      )}
    </div>
  )
}

function SingleChart({
  run,
  time,
  onSeek,
  metric,
}: Omit<Props, 'setMetric' | 'metric'> & { metric: keyof typeof metrics }) {
  const [hover, setHover] = useState<number>()
  const [width, setWidth] = useState(500)
  const chart = useRef<HTMLDivElement>(null)
  const gradient = useId()
  const peakId = useId()
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(200, Math.round(entry.contentRect.width))),
    )
    observer.observe(chart.current!)
    return () => observer.disconnect()
  }, [])
  const { read, unit } = metrics[metric]
  const digits = metric === 'Max fin' || metric === 'Mach' || metric === 'CG offset' ? 3 : 2
  const values = useMemo(
    () => run.frames.map((frame, i) => read(frame, i, run)),
    [run, run.frames.length, read],
  )
  const graph = useMemo(
    () => plot(run, width, metric, values),
    [run, run.events.length, width, metric, values],
  )
  const { x, y, xTicks, yTicks, point, lines, markers, duration, left, right, span, peak } = graph
  const reading = (value?: number) => {
    if (value === undefined) return '—'
    const n = Number(value.toFixed(digits)).toFixed(digits)
    return metric === 'Mach' ? 'Mach ' + n : n
  }
  const cursor = point(time)
  const preview = hover === undefined ? undefined : point(hover)

  function inspect(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    const px = ((event.clientX - bounds.left) * width) / bounds.width
    const py = ((event.clientY - bounds.top) * height) / bounds.height
    const hit = markers.find((marker) => Math.hypot(marker.x - px, marker.y - py) < 6)
    const t = hit?.time ?? point((duration * (px - left)) / span).time
    setHover(t)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) onSeek(t)
  }
  function key(event: KeyboardEvent) {
    const delta = event.shiftKey ? 1 : DT
    const next: Record<string, number> = {
      ArrowLeft: time - delta,
      ArrowRight: time + delta,
      Home: 0,
      End: duration,
    }
    if (Object.hasOwn(next, event.key)) {
      event.preventDefault()
      setHover(undefined)
      onSeek(point(next[event.key]).time)
    }
  }

  return (
    <>
      <div className="flight-chart-header">
        <div className="flight-chart-readout">
          <strong>
            {reading(cursor.value)} <span>{unit}</span>
          </strong>
          {peak && (
            <button
              className="flight-chart-peak"
              type="button"
              aria-label="Jump to peak"
              aria-describedby={peakId}
              title={`Jump to the recorded peak at ${peak.seconds.toFixed(2)} s`}
              onClick={() => onSeek(peak.time)}
            >
              <LocateFixed aria-hidden="true" />
              <span id={peakId}>
                Peak {reading(peak.value)} {unit} · {peak.seconds.toFixed(2)} s
              </span>
            </button>
          )}
        </div>
      </div>
      <div
        ref={chart}
        className="flight-chart-plot"
        data-metric={metric}
        role="slider"
        tabIndex={0}
        aria-label={metric + ' chart, flight time'}
        aria-valuemin={0}
        aria-valuemax={duration}
        aria-valuenow={cursor.time}
        aria-valuetext={`${cursor.seconds.toFixed(2)} s, ${reading(cursor.value)} ${unit}`}
        onKeyDown={key}
        onPointerMove={inspect}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          inspect(e)
        }}
        onPointerUp={(e) => {
          if (e.pointerType === 'touch') setHover(undefined)
        }}
        onPointerLeave={() => setHover(undefined)}
        onPointerCancel={() => setHover(undefined)}
      >
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-color)" stopOpacity=".22" />
              <stop offset="100%" stopColor="var(--chart-color)" stopOpacity=".015" />
            </linearGradient>
          </defs>
          {peak &&
            yTicks.map((n) => (
              <g key={n}>
                <line
                  x1={left}
                  x2={right}
                  y1={y(n)}
                  y2={y(n)}
                  stroke={n === 0 ? 'var(--chart-axis)' : 'var(--trace-grid)'}
                />
                <text x={left - 8} y={y(n) + 3.5} textAnchor="end">
                  {metric === 'Pressure' ? +n.toFixed(2) : tickLabel(n)}
                </text>
              </g>
            ))}
          {xTicks.map((t) => (
            <g key={t}>
              <line
                x1={x(t)}
                x2={x(t)}
                y1={top}
                y2={bottom}
                stroke="var(--trace-grid)"
                strokeDasharray="3 3"
              />
              <text x={x(t)} y={bottom + 17} textAnchor="middle">
                {trim(t)}s
              </text>
            </g>
          ))}
          {!peak && (
            <text textAnchor="middle" x={width / 2} y={60}>
              {metric === 'Pressure' ? 'No reference pressure' : 'Need two recorded poses'}
            </text>
          )}
          {lines.map(({ line, area }, i) => (
            <g key={i}>
              <path d={area} fill={`url(#${gradient})`} />
              <path
                d={line}
                fill="none"
                stroke="var(--chart-color)"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </g>
          ))}
          {metric === 'Mach' && y(1) >= top && (
            <line
              x1={left}
              x2={right}
              y1={y(1)}
              y2={y(1)}
              stroke="var(--trace-label, #718198)"
              strokeDasharray="5 4"
            />
          )}
          {markers.map((event, i) => (
            <circle
              key={i}
              cx={event.x}
              cy={event.y}
              r={3}
              fill="var(--panel, white)"
              stroke="var(--chart-color)"
              strokeWidth={1.7}
            />
          ))}
          <line
            x1={cursor.x}
            x2={cursor.x}
            y1={top}
            y2={bottom}
            stroke="var(--trace-cursor, #30435b)"
            strokeDasharray="3 2"
          />
          {cursor.value !== undefined && (
            <circle
              cx={cursor.x}
              cy={cursor.y}
              r={4.75}
              fill="var(--chart-color)"
              stroke="var(--panel, white)"
              strokeWidth={2}
            />
          )}
          {preview?.value !== undefined && (
            <circle
              cx={preview.x}
              cy={preview.y}
              r={3.5}
              fill="var(--trace-cursor, #30435b)"
              stroke="var(--panel, white)"
              strokeWidth={1.5}
            />
          )}
        </svg>
        {preview && (
          <div
            className="flight-chart-tip"
            style={{
              left: Math.max(0, Math.min(width - 158, preview.x - 79)),
              [preview.y < 60 ? 'bottom' : 'top']: 14,
            }}
          >
            {markers
              .filter((m) => m.time === preview.time)
              .map((m) => (
                <b key={m.label}>{m.label}</b>
              ))}
            {preview.seconds.toFixed(2)} s · {reading(preview.value)} {unit}
          </div>
        )}
      </div>
    </>
  )
}
