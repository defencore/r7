import { sampleTime } from '../physics/clock'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DT } from '../physics'
import { traces, traceY } from '../flight/traces'
import type { Recording } from '../flight/recorder'
import type { Frame } from '../types'
import './flightTimeline.css'

const series = [
  { key: 'altitude', name: 'Altitude', unit: 'm', read: (f: Frame) => f.position.y },
  { key: 'speed', name: 'Speed', unit: 'm/s', read: (f: Frame) => f.speed },
  { key: 'g', name: 'G-load', unit: 'g', read: (f: Frame) => f.g },
] as const

type Props = {
  run: Recording
  time: number
  seek: (time: number) => void
  detailed?: boolean
}

function plot(frames: Frame[], width: number, showAltitude: boolean) {
  const samples = traces(frames, width)
  const last = frames.length - 1
  const signed = showAltitude && samples.altitude.minimum < 0
  const lines = series.map((item) => {
    const { indices, minimum, peak } = samples[item.key]
    const scale = traceY(minimum, peak, signed)
    const y = (frame: Frame) => scale(item.read(frame))
    const path = indices
      .map((i) => ((1000 * i) / (last || 1)).toFixed(2) + ',' + y(frames[i]).toFixed(2))
      .join(' ')
    return { ...item, color: `var(--trace-${item.key})`, path, peak, minimum, y }
  })
  return { lines, signed }
}

export function FlightTimeline({ run, time, seek, detailed }: Props) {
  const { frames } = run
  const last = frames.length - 1
  const end = frames[last].time
  const duration = sampleTime(frames[last])
  const sample = frames[Math.round(time / DT)] ?? frames[0]
  const cursor = end ? (100 * sample.time) / end : 0
  const chart = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(400)
  const [hover, setHover] = useState<number>()
  const [hidden, setHidden] = useState<string[]>([])
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(1, Math.round(entry.contentRect.width))),
    )
    observer.observe(chart.current!)
    return () => observer.disconnect()
  }, [])
  const showAltitude = !hidden.includes('altitude')
  const { lines, signed } = useMemo(
    () => plot(frames, width, showAltitude),
    [frames, last, width, showAltitude],
  )
  const tickLimit = width > 520 ? 6 : width > 245 ? 4 : 2
  const ticks = end ? Math.min(tickLimit, last) : tickLimit
  const preview = !end || hover === undefined ? undefined : frames[Math.round(hover * last)]
  const describe = (frame: Frame) =>
    series.map((s) => s.name + ' ' + s.read(frame).toFixed(2) + ' ' + s.unit).join(', ')

  return (
    <div className={'timebar' + (detailed ? ' detailed' : '')}>
      <div className="traceLegend">
        {lines.map(({ key, name, unit, read, peak, minimum, color }) => (
          <button
            key={key}
            type="button"
            aria-label={'Show ' + name + ' curve'}
            aria-pressed={!hidden.includes(key)}
            disabled={hidden.length === series.length - 1 && !hidden.includes(key)}
            title={
              name +
              ' · Peak ' +
              peak.toFixed(2) +
              ' ' +
              unit +
              (minimum < 0 ? ' · Low ' + minimum.toFixed(2) + ' ' + unit : '')
            }
            onClick={() =>
              setHidden(hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key])
            }
          >
            <span>
              <i style={{ background: color }} />
              {name}
            </span>
            {detailed && (
              <strong>
                {read(sample).toFixed(2)} {unit}
              </strong>
            )}
          </button>
        ))}
        {signed ? (
          <span title="Zero is centered. Each curve uses its largest absolute reading as 100%.">
            ±100% scale
          </span>
        ) : (
          <span title="Each curve is scaled from zero to its own recorded peak.">100% = peak</span>
        )}
      </div>
      <div className="tracePlot" ref={chart}>
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          {Array.from({ length: ticks + 1 }, (_, i) => (
            <path key={i} d={`M${(1000 * i) / ticks} 0v100`} stroke="var(--trace-grid)" />
          ))}
          <path d="M0 0H1000 M0 50H1000" stroke="var(--trace-guide)" strokeDasharray="2 4" />
          {signed && <path d="M0 50H1000" stroke="var(--trace-cursor, #64748b)" opacity=".65" />}
          {end > 0 &&
            lines.map(
              ({ key, path, color }) =>
                !hidden.includes(key) && <polyline key={key} points={path} stroke={color} />,
            )}
        </svg>
        {detailed && (
          <div className="traceScale" aria-hidden="true">
            <span>100%</span>
            <span>{signed ? '0%' : '50%'}</span>
            <span>{signed ? '−100%' : '0%'}</span>
          </div>
        )}
        {end > 0 && (
          <>
            <i className="traceCursor" style={{ left: cursor + '%' }} />
            {lines.map(
              ({ key, color, y }) =>
                !hidden.includes(key) && (
                  <i
                    className="tracePoint"
                    key={key}
                    style={{ left: cursor + '%', top: y(sample) + '%', background: color }}
                  />
                ),
            )}
          </>
        )}
        <div className="track">
          <div className="elapsed" style={{ width: cursor + '%' }} />
          {run.events.map((e, i) => (
            <span className="eventMark" key={i} style={{ left: (100 * e.time) / (end || 1) + '%' }} />
          ))}
          <div className="knob" style={{ left: cursor + '%' }} />
        </div>
        <div className="ticks">
          {Array.from({ length: ticks + 1 }, (_, i) => (
            <span key={i}>{Number((((duration || 60) * i) / ticks).toFixed(end < 2 ? 2 : 1))}s</span>
          ))}
        </div>
        <input
          aria-label={detailed ? 'Combined chart time' : 'Flight timeline'}
          aria-valuetext={sampleTime(sample).toFixed(2) + ' s, ' + describe(sample)}
          type="range"
          min="0"
          step={DT}
          max={end || 60}
          value={sample.time}
          disabled={!end}
          onChange={(e) => seek(e.currentTarget.valueAsNumber)}
          onPointerMove={(e) => {
            if (!end || e.pointerType === 'touch' || e.buttons) return setHover(undefined)
            const rect = chart.current!.getBoundingClientRect()
            setHover(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)))
          }}
          onPointerDown={() => setHover(undefined)}
          onPointerLeave={() => setHover(undefined)}
        />
        {preview && (
          <div className="tracePreview" style={{ left: (100 * preview.time) / end + '%' }}>
            <div style={{ left: Math.min(-4, Math.max(4 - 154, (-154 * preview.time) / end)) }}>
              <strong>T+{sampleTime(preview).toFixed(2)} s</strong>
              {lines.map(({ key, name, unit, color, read }) => (
                <div key={key}>
                  <i style={{ background: color }} />
                  {name}
                  <b>
                    {read(preview).toFixed(2)} {unit}
                  </b>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
