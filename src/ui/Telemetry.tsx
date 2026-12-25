import { sampleTime } from '../physics/clock'
import { Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react'
import { AttitudeGlobe } from './AttitudeGlobe'
import { FlightTimeline } from './FlightTimeline'
import { TelemetryGauge } from './TelemetryGauge'
import type { Recorder } from '../flight/recorder'
import { clock } from '../flight/models'
import { Select } from './Fields'

export const rates = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25]

export function Telemetry({
  rec,
  toggle,
  update,
  reset,
}: {
  rec: Recorder
  toggle: () => void
  update: () => void
  reset: () => void
}) {
  const f = rec.frame
  const { position: p } = f
  const peaks = rec.peaks
  // A horizontal flight may hit the field before the automatic apogee event.
  const descendingFromLaunch =
    peaks.altitudeTime === 0 &&
    p.y < peaks.altitude &&
    (f.landed || p.y < 0 || rec.run.config.elevation === 0)
  const end = rec.latest.time
  const { rocket } = rec.run.config
  const seek = (t: number) => {
    rec.seek(t)
    update()
  }
  return (
    <footer>
      <div className="telemetry" role="group" aria-label="Flight telemetry">
        <svg
          className="broadcastShade"
          viewBox="0 0 1000 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M0 0 H305 C355 0 363 78 425 100 H0 Z M1000 0 H695 C645 0 637 78 575 100 H1000 Z" />
        </svg>
        <TelemetryGauge label="Altitude" unit="m" value={p.y} peak={peaks.altitude} minimum={100} />
        <TelemetryGauge label="Speed" unit="m/s" value={f.speed} peak={peaks.speed} minimum={50} />
        <TelemetryGauge label="G-load" unit="g" value={f.g} digits={2} peak={peaks.g} minimum={10} />
        <div className="missionClock">
          <div className="missionTrack" aria-hidden="true">
            <i style={{ width: (end ? (100 * f.time) / end : 0) + '%' }} />
          </div>
          <time>
            <span>T+</span>
            {clock(sampleTime(f))}
          </time>
          <div className="missionName" title={rocket.name}>
            <span>{rocket.name}</span>
            {rec.started && <b> · Flight {rec.run.id}</b>}
          </div>
        </div>
        <TelemetryGauge
          label="Range"
          unit="m"
          value={Math.hypot(p.x, p.z)}
          peak={peaks.range}
          minimum={50}
        />
        <TelemetryGauge
          label="Apogee"
          unit="m"
          value={f.apogee}
          time={f.passedApogee || descendingFromLaunch ? peaks.altitudeTime : undefined}
        />
        <AttitudeGlobe frame={f} azimuth={rec.run.config.azimuth} />
      </div>
      <div className="transport">
        <div className="controls">
          <button
            className="iconBtn"
            title="Jump to start"
            aria-label="Jump to start"
            disabled={!rec.started}
            onClick={() => seek(0)}
          >
            <SkipBack fill="currentColor" />
          </button>
          <button
            className="playBtn"
            aria-label={rec.playing ? 'Pause simulation' : 'Play simulation'}
            title="Play or pause (Space)"
            onClick={toggle}
          >
            {rec.playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </button>
          <button
            className="iconBtn"
            title="Jump to latest frame"
            aria-label="Jump to latest frame"
            disabled={!rec.started}
            onClick={() => seek(end)}
          >
            <SkipForward fill="currentColor" />
          </button>
        </div>
        <Select
          compact
          label="Playback speed"
          options={rates.map((r) => [String(r), r + '×'])}
          value={String(rec.rate)}
          change={(v) => {
            rec.rate = Number(v)
            update()
          }}
        />
        <time>T+{clock(sampleTime(f))}</time>
        <FlightTimeline run={rec.run} time={f.time} seek={seek} />
        <button
          className="iconBtn restart"
          title="Reset flight (R)"
          aria-label="Reset flight"
          onClick={reset}
        >
          <RotateCcw />
        </button>
      </div>
    </footer>
  )
}
