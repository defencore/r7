import { useMemo, useState } from 'react'
import { ChevronUp } from 'lucide-react'
import type { Recorder, Recording } from '../flight/recorder'
import type { FinAxes, Frame } from '../types'
import { angleReadings } from '../physics/angles'
import { finSetLabels } from '../physics/finLabels'
import { mix } from '../physics/fins'
import { finLoads, finPeaks } from '../physics/loads'
import { TelemetryGauge } from './TelemetryGauge'
import './finLoads.css'
import './angleReadings.css'

function signed(value: number, digits: number) {
  const rounded = Number(value.toFixed(digits))
  return (rounded > 0 ? '+' : '') + rounded.toFixed(digits)
}

function finStatus(fin: ReturnType<typeof finLoads>[number]) {
  if (fin.detached) return 'Detached'
  if (fin.stalled) return 'Stall · ' + Math.round(fin.efficiency * 100) + '%'
  return null
}

export function LoadSummary({ frame }: { frame: Frame }) {
  return (
    <div className="loadSummary">
      <span>
        Total <b>{frame.g.toFixed(2)} g</b>
      </span>
      <span>
        Axial <b>{signed(frame.axialG, 2)} g</b>
      </span>
      <span>
        Lateral <b>{frame.lateralG.toFixed(2)} g</b>
      </span>
    </div>
  )
}

function FinTable({ run, frame, seek }: { run: Recording; frame: Frame; seek: (t: number) => void }) {
  const { config, frames } = run
  const labels = useMemo(() => finSetLabels(config.rocket.fins), [config.rocket.fins])
  const peaks = useMemo(() => finPeaks(config, frames), [config, frames])
  const fins = finLoads(config, frame)
  if (!fins.length) return <p className="note">This model has no Freeform Fin Sets.</p>
  if (!fins.some((f) => f.active))
    return (
      <p className="note">
        Fin control was off for this flight. For a new flight, select Manual or Waypoints under Guidance
        and enable a Freeform Fin Set.
      </p>
    )
  return (
    <table className="finTable" aria-label="Estimated control fin loads">
      <thead>
        <tr>
          <th>Control fin</th>
          <th>Angle</th>
          <th>Normal</th>
          <th>Peak</th>
        </tr>
      </thead>
      <tbody>
        {fins.map((fin, i) => {
          const peak = peaks[i]
          const name = labels.get(fin.id) + ' · ' + fin.index
          const status = finStatus(fin)
          const { overload } = fin
          const missing = fin.detached && !fin.normal && !overload
          return (
            <tr
              key={fin.id + '-' + fin.index}
              className={
                frame.maxFinLoad > 0 && Math.abs(fin.normal) === frame.maxFinLoad ? 'mostLoaded' : ''
              }
            >
              <td>
                {name}
                {status && <small className="finStatus">{status}</small>}
                {overload && (
                  <small className="finStatus">
                    Root {Math.abs(overload.moment).toPrecision(4)} / {overload.limit.toPrecision(4)} N·m
                  </small>
                )}
              </td>
              {fin.active ? (
                <>
                  <td>{missing ? '—' : signed(fin.angle, 1) + '°'}</td>
                  <td>{missing ? '—' : signed(fin.normal, 3) + ' N'}</td>
                  <td>
                    {peak.peak ? (
                      <button
                        className="finPeak"
                        title={'View peak at ' + peak.time.toFixed(2) + ' s'}
                        aria-label={'View peak for ' + name + ' at ' + peak.time.toFixed(2) + ' s'}
                        onClick={() => seek(peak.time)}
                      >
                        {peak.peak.toFixed(3)} N <small>{peak.time.toFixed(2)} s</small>
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </>
              ) : (
                <td colSpan={3}>Inactive</td>
              )}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

export function FinLog({
  run,
  frame,
  seek,
}: {
  run: Recording
  frame: Frame
  seek: (t: number) => void
}) {
  return (
    <>
      <LoadSummary frame={frame} />
      <FinTable run={run} frame={frame} seek={seek} />
      <p className="note">
        Normal force is the estimated load from steering, signed in each fin’s local direction. Select a
        peak to see that instant. Roll loads assume opposing forces.{' '}
        {run.physicsVersion >= 7 &&
          'Stall shows remaining steering effectiveness. Detached fins retain their peak reading. '}
        {run.physicsVersion >= 8 &&
          'During overload, Root shows bending moment / estimated limit. Brief peaks can subside before the fin detaches. '}
        Hinge torque and structural stress are outside this model.
      </p>
    </>
  )
}

// The bar follows the actual axis, even when the command has already reversed.
function AxisReadings({ applied, target }: { applied: FinAxes; target: FinAxes }) {
  return (
    <span className="finAxes">
      <span className="finLegend">
        <span>Applied</span>
        <span>Target</span>
        <ChevronUp aria-hidden="true" />
      </span>
      {(['pitch', 'yaw', 'roll'] as const).map((axis) => {
        const actual = applied[axis]
        const requested = target[axis]
        const percent = signed(actual * 100, 0) + '%'
        return (
          <span
            className="finAxis"
            key={axis}
            title={`${axis} · Applied ${percent} · Target ${signed(requested * 100, 0)}%`}
          >
            <span>{axis}</span>
            <span className="finTrack" aria-hidden="true">
              <i
                style={{ left: 50 + 50 * Math.min(0, actual) + '%', width: Math.abs(actual) * 50 + '%' }}
              />
              <em style={{ left: 50 + requested * 50 + '%' }} />
            </span>
            <b>{percent}</b>
          </span>
        )
      })}
    </span>
  )
}

function degreesMinutes(value: number | null, heading: boolean) {
  if (value === null) return '—'
  // Round first so the carry at 59½ minutes reaches the next degree, including north.
  const circle = 360 * 60
  const minutes = heading
    ? ((Math.round(value * 60) % circle) + circle) % circle
    : Math.round(Math.abs(value) * 60)
  const sign = heading || !minutes ? '' : value < 0 ? '−' : '+'
  return sign + Math.floor(minutes / 60) + '°' + String(minutes % 60).padStart(2, '0') + '′'
}

type Attitude = ReturnType<typeof angleReadings>

export function angleRows(actual: Attitude, target: Attitude) {
  return (['pitch', 'heading', 'roll'] as const).map((axis) => {
    const label = axis[0].toUpperCase() + axis.slice(1)
    const current = degreesMinutes(actual[axis], axis === 'heading')
    const requested = degreesMinutes(target[axis], axis === 'heading')
    const title = `${label} · Actual ${current} · Target ${requested}`
    return { label, current, requested, title }
  })
}

function AngleReadings({ rows }: { rows: ReturnType<typeof angleRows> }) {
  return (
    <span className="finAxes angleReadings">
      <span className="finLegend">
        <ChevronUp aria-hidden="true" />
        <span>Actual</span>
        <span>Target</span>
      </span>
      {rows.map(({ label, current, requested, title }) => (
        <span className="finAxis" key={label} title={title}>
          <span>{label}</span>
          <b>{current}</b>
          <b>{requested}</b>
        </span>
      ))}
    </span>
  )
}

// Compact rows keep the rocket and attitude dial visible while steering.
function LiveGrid({ run, frame }: { run: Recording; frame: Frame }) {
  const sets = run.config.rocket.fins
  const labels = useMemo(() => finSetLabels(sets), [sets])
  const fins = finLoads(run.config, frame).filter((f) => f.active)
  const rows: (typeof fins)[] = []
  for (const fin of fins) {
    if (fin.index === 1) rows.push([])
    rows.at(-1)!.push(fin)
  }
  const count = Math.max(0, ...rows.map((row) => row.length))
  return (
    <div className="finDetails">
      <LoadSummary frame={frame} />
      <table aria-label="Live estimates for each control fin">
        <thead>
          <tr>
            <th>{rows.length === 1 ? 'Fin set' : rows.length + ' sets'}</th>
            {Array.from({ length: count }, (_, i) => (
              <th key={i}>#{i + 1}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const first = row[0]
            return (
              <tr key={first.id}>
                <td>{labels.get(first.id)}</td>
                {row.map((f) => {
                  const status = finStatus(f)
                  return (
                    <td
                      key={f.index}
                      title={labels.get(f.id) + ' · ' + f.index}
                      className={
                        frame.maxFinLoad > 0 && Math.abs(f.normal) === frame.maxFinLoad
                          ? 'mostLoaded'
                          : ''
                      }
                    >
                      {(!f.detached || !!f.normal || !!f.overload) && (
                        <>
                          {signed(f.normal, 3)} N<small>{signed(f.angle, 1)}°</small>
                        </>
                      )}
                      {status && <small className="finStatus">{status}</small>}
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function LiveFinLoads({ rec }: { rec: Recorder }) {
  const [open, setOpen] = useState(false)
  const { frame, run } = rec
  const peaks = rec.peaks
  const aim = rec.angleTarget
  const angles = aim && angleRows(angleReadings(frame), angleReadings(aim))
  // Before release the controls preview deflection with zero aerodynamic load.
  const display = rec.started || frame.onGuide ? frame : { ...frame, ...rec.controls }
  const target =
    !rec.started && run.config.control === 'manual' ? mix(rec.input) : (frame.servo?.target ?? display)
  return (
    <div className="liveFinLoads">
      {open && <LiveGrid run={run} frame={display} />}
      <button
        type="button"
        className="loadToggle"
        aria-label="Live fin loads"
        aria-description={angles
          ?.map(({ title }) => title)
          .join('. ')
          .replaceAll('°', ' degrees ')
          .replaceAll('′', ' arcminutes')
          .replaceAll('—', 'undefined')}
        title={open ? 'Hide individual fin readings' : 'Show forces and angles for each fin'}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <TelemetryGauge
          label="Max fin"
          unit="N"
          digits={3}
          value={frame.maxFinLoad}
          peak={peaks.fin}
          minimum={1}
        />
        <TelemetryGauge
          label="Lateral"
          unit="g"
          digits={2}
          value={frame.lateralG}
          peak={peaks.lateralG}
          minimum={1}
        />
        {angles ? <AngleReadings rows={angles} /> : <AxisReadings applied={display} target={target} />}
      </button>
    </div>
  )
}
