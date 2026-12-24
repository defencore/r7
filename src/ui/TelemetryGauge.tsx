import { fixed } from '../flight/models'
import './telemetry.css'

// Open-bottom circular dial. Both ends sit 36° below the horizon.
const arc = 'M 13.594 76.45 A 45 45 0 1 1 86.406 76.45'
const ticks = Array.from({ length: 11 }, (_, i) => (
  <path
    key={i}
    transform={`rotate(${25.2 * i - 126} 50 50)`}
    d="M50 8 v2"
    stroke="#fff"
    opacity=".46"
    strokeWidth=".8"
  />
))

// The scale expands in 1–2–5 steps and holds its range through descent.
function dialLimit(peak: number, minimum: number) {
  const value = Math.max(peak, minimum)
  const base = 10 ** Math.floor(Math.log10(value))
  return base * (value <= base ? 1 : value <= 2 * base ? 2 : value <= 5 * base ? 5 : 10)
}

type Gauge = {
  label: string
  unit: string
  value: number
  digits?: number
} & ({ peak: number; minimum: number } | { time: number | undefined })

export function TelemetryGauge(props: Gauge) {
  const { label, unit, value, digits = 1 } = props
  const signed = value < 0
  const limit = 'peak' in props ? dialLimit(Math.max(props.peak, Math.abs(value)), props.minimum) : 0
  const fraction = (v: number) => (signed ? 0.5 + v / (2 * limit) : v / limit)
  const scale = signed ? `−${limit} to +${limit}` : `0–${limit}`
  const title = limit
    ? `${label} · ${scale} ${unit} · Peak through the selected time`
    : 'Highest altitude so far · Time shown after apogee'
  const reading = fixed(value, digits)
  return (
    <span
      className="metric"
      title={title}
      data-digits={reading.length}
      data-negative={signed || undefined}
    >
      <svg className="statDial" viewBox="0 0 100 100" aria-hidden="true">
        {'peak' in props ? (
          <>
            {ticks}
            <path d={arc} stroke="#ffffff50" strokeWidth="2.1" />
            <path
              d={arc}
              pathLength={1}
              strokeDasharray={`${Math.abs(fraction(value) - fraction(0))} 1`}
              strokeDashoffset={signed ? -fraction(value) : undefined}
              stroke="white"
              strokeWidth="2.1"
            />
            <path
              transform={`rotate(${252 * fraction(props.peak) - 126} 50 50)`}
              d="M 50 1.8 v 6.4"
              stroke="var(--peak)"
              strokeWidth="2.1"
            />
          </>
        ) : (
          <>
            <path d="M 13.594 76.45 A 45 45 0 0 1 50 5" stroke="white" strokeWidth="2.1" />
            <path d="M 50 5 A 45 45 0 0 1 86.406 76.45" stroke="#ffffffaf" strokeDasharray="2 3" />
            <circle cx="50" cy="5" r="2.6" fill="var(--peak)" />
          </>
        )}
      </svg>
      <span className="statName">
        {label} <span>{unit}</span>
      </span>
      <span className="statValue">
        {reading} <span>{unit}</span>
      </span>
      <span className="statPeak">
        {'peak' in props ? (
          <>
            <span className="peakLabel">Peak</span>
            <span>
              {fixed(props.peak, digits)}
              <span className="peakUnit"> {unit}</span>
            </span>
          </>
        ) : props.time === undefined ? (
          'Pending'
        ) : (
          <span>T+{fixed(props.time, 2)} s</span>
        )}
      </span>
    </span>
  )
}
