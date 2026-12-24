import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { LocateFixed } from 'lucide-react'
import type { Recording } from '../flight/recorder'
import { chartScale, niceInterval } from '../flight/traces'
import type { Frame } from '../types'
import { DT } from '../physics'
import { FlightTimeline } from './FlightTimeline'
import './flightChart.css'

const metrics = {
  Altitude: { read: (f: Frame) => f.position.y, unit: 'm' },
  Speed: { read: (f: Frame) => f.speed, unit: 'm/s' },
  Airspeed: { read: (f: Frame) => f.airspeed, unit: 'm/s' },
  Thrust: { read: (f: Frame) => f.thrust, unit: 'N' },
  Impulse: { read: (f: Frame) => f.impulse, unit: 'N·s' },
  'G-load': { read: (f: Frame) => f.g, unit: 'g' },
  'Lateral g': { read: (f: Frame) => f.lateralG, unit: 'g' },
  'Max fin': { read: (f: Frame) => f.maxFinLoad, unit: 'N' },
}
export type Metric = keyof typeof metrics | 'Overview'
const hints: Partial<Record<Metric, string>> = {
  Overview: 'Altitude, speed and G-load on the same time axis',
  'Max fin': 'Largest estimated normal force on any single fin',
  Speed: 'Speed relative to the ground, including vertical motion',
  Airspeed: 'Speed relative to the surrounding air',
  Thrust: 'Mean motor thrust over the preceding 0.01 s',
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
  left = 39,
  height = 136
const trim = (n: number) => +n.toFixed(3)
const tickLabel = (n: number) =>
  Math.abs(n) >= 1e6
    ? trim(n / 1e6) + 'M'
    : Math.abs(n) >= 1000
      ? trim(n / 1000) + 'k'
      : +n.toPrecision(3)

function plot(run: Recording, width: number, read: (f: Frame) => number) {
  const { frames, events } = run
  const last = frames.length - 1
  const duration = frames[last].time
  const right = width - 20
  const span = right - left
  const index = (t: number) => Math.max(0, Math.min(last, Math.round(t / DT)))

  // Keep both extrema of each pixel column, in time order. Taking one sample
  // per column could entirely erase a short acceleration peak at ignition.
  const samples = [0]
  const stride = Math.max(1, Math.ceil(last / span))
  let peakIndex = 0
  let minimum = Math.min(read(frames[0]), read(frames[last]))
  for (let i = 1; i < last; i += stride) {
    let low = i,
      high = i
    for (let j = i + 1; j < Math.min(i + stride, last); j++) {
      if (read(frames[j]) < read(frames[low])) low = j
      if (read(frames[j]) > read(frames[high])) high = j
    }
    if (read(frames[high]) > read(frames[peakIndex])) peakIndex = high
    minimum = Math.min(minimum, read(frames[low]))
    if (low === high) samples.push(low)
    else samples.push(Math.min(low, high), Math.max(low, high))
  }
  samples.push(last)
  if (read(frames[last]) > read(frames[peakIndex])) peakIndex = last
  const { ticks: yTicks, fraction } = chartScale(minimum, read(frames[peakIndex]))
  const xStep = Math.max(DT, niceInterval((duration || 1) / Math.floor(span / 50)))
  const xTicks = Array.from({ length: 1 + Math.floor(duration / xStep) }, (_, i) => i * xStep)
  const x = (t: number) => left + (span * t) / (duration || 1)
  const y = (v: number) => bottom - (bottom - top) * fraction(v)
  const point = (t: number) => {
    const frame = frames[index(t)]
    const value = read(frame)
    return { x: x(frame.time), y: y(value), time: frame.time, value }
  }
  const line =
    'M' + samples.map((i) => `${trim(x(frames[i].time))},${trim(y(read(frames[i])))}`).join(' L')
  const area = line + ` V${y(0)} H${left} Z`
  const markers = events.map((event) => ({ ...point(event.time), label: event.label }))
  const peak = point(frames[peakIndex].time)
  return { x, y, xTicks, yTicks, point, line, area, markers, duration, right, span, peak }
}

export function FlightChart({ run, time, onSeek, metric, setMetric }: Props) {
  return (
    <div className="flight-chart">
      <div className="flight-chart-header">
        <div role="group" aria-label="Flight chart metric">
          {(['Overview', ...Object.keys(metrics)] as Metric[]).map((name) => (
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
  const digits = metric === 'Max fin' ? 3 : 2
  const graph = useMemo(
    () => plot(run, width, read),
    [run, run.frames.length, run.events.length, width, read],
  )
  const { x, y, xTicks, yTicks, point, line, area, markers, duration, right, span, peak } = graph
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
            {cursor.value.toFixed(digits)} <span>{unit}</span>
          </strong>
          <button
            className="flight-chart-peak"
            type="button"
            aria-label="Jump to peak"
            aria-describedby={peakId}
            title={`Jump to the highest recorded value at ${peak.time.toFixed(2)} s`}
            onClick={() => onSeek(peak.time)}
          >
            <LocateFixed aria-hidden="true" />
            <span id={peakId}>
              Peak {peak.value.toFixed(digits)} {unit} · {peak.time.toFixed(2)} s
            </span>
          </button>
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
        aria-valuetext={`${cursor.time.toFixed(2)} s, ${cursor.value.toFixed(digits)} ${unit}`}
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
          {yTicks.map((n) => (
            <g key={n}>
              <line
                x1={left}
                x2={right}
                y1={y(n)}
                y2={y(n)}
                stroke={n === 0 ? 'var(--chart-axis)' : 'var(--trace-grid)'}
              />
              <text x={left - 8} y={y(n) + 3.5} textAnchor="end">
                {tickLabel(n)}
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
          <path d={area} fill={`url(#${gradient})`} />
          <path
            d={line}
            fill="none"
            stroke="var(--chart-color)"
            strokeWidth={2}
            strokeLinejoin="round"
          />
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
          <circle
            cx={cursor.x}
            cy={cursor.y}
            r={4.75}
            fill="var(--chart-color)"
            stroke="var(--panel, white)"
            strokeWidth={2}
          />
          {preview && (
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
            {preview.time.toFixed(2)} s · {preview.value.toFixed(digits)} {unit}
          </div>
        )}
      </div>
    </>
  )
}
