import { timeAtTick } from '../physics/clock'
import { useMemo, useState, type ReactNode } from 'react'
import { ChevronUp } from 'lucide-react'
import type { Recorder, Recording } from '../flight/recorder'
import type { FinFlow, Frame } from '../types'
import { axisReadings } from '../flight/axisReadings'
import { angleReadings } from '../physics/angles'
import { finSetLabels } from '../physics/finLabels'
import { finLossEnabled, missing } from '../physics/airflow'
import { airframe } from '../physics/airframe'
import { finKey } from '../physics/fins'
import { mixControls } from '../physics/routing'
import { finLoads, finPeaks } from '../physics/loads'
import { TelemetryGauge } from './TelemetryGauge'
import './finLoads.css'
import './angleReadings.css'

function signed(value: number, digits: number) {
  const rounded = Number(value.toFixed(digits))
  return (rounded > 0 ? '+' : '') + rounded.toFixed(digits)
}

function finStatus(fin: FinFlow) {
  if (fin.detached) return 'Detached'
  if (fin.stalled) return 'Stall · ' + Math.round(fin.efficiency * 100) + '%'
  if (fin.overload) return 'Overload'
  return null
}

type FinReading = ReturnType<typeof finLoads>[number]

function unavailable(fin: FinReading, frame: Frame) {
  return missing(frame.finFlow?.[finKey(fin.id, fin.index)], frame.time)
}

// A wake can reach a neutral or fixed fin without causing it to stall.
// Suppress changes that round to zero at the displayed precision.
function wakeReadings(frame: Frame) {
  const readings = new Map<string, ReactNode>()
  function metric(value: number, unit: string) {
    const text = signed(value, 1)
    return Number(text) ? (
      <span>
        {text}
        {unit}
      </span>
    ) : null
  }
  for (const [key, wake] of Object.entries(frame.wake ?? {})) {
    if (missing(frame.finFlow?.[key], frame.time)) continue
    const pressure = metric((wake.pressureRatio - 1) * 100, '%')
    const angle = metric(wake.angle, '°')
    if (!pressure && !angle) continue
    readings.set(
      key,
      <small
        className="finWake"
        title="Estimated changes in dynamic pressure and flow angle caused by upstream fins"
      >
        Wake {pressure} {angle}
      </small>,
    )
  }
  return readings
}

function HingeReading({ fin, compact }: { fin: FinReading; compact?: boolean }) {
  const { hingeMoment, servoLoad } = fin
  if (hingeMoment === undefined) return null
  const moment =
    hingeMoment && Math.abs(hingeMoment) < 0.001
      ? (hingeMoment > 0 ? '+' : '') + hingeMoment.toExponential(1)
      : signed(hingeMoment, 3)
  return (
    <>
      <span className="hingeMoment" title="Estimated moment about the hinge">
        {moment}
        {!compact && ' N·m'}
      </span>
      {servoLoad !== undefined && (
        <small
          className={'servoLoad' + (servoLoad >= 1 ? ' atLimit' : '')}
          title="Servo demand as a percentage of stall torque"
        >
          {servoLoad > 0 && servoLoad < 0.001 ? '<0.1' : +(servoLoad * 100).toFixed(1)}%
        </small>
      )}
    </>
  )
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

type FinLogProps = { run: Recording; frame: Frame; seek: (t: number) => void }

function FinTable({ run, frame, seek, wake }: FinLogProps & { wake: ReturnType<typeof wakeReadings> }) {
  const { config, frames } = run
  const labels = useMemo(() => finSetLabels(config.rocket.fins), [config.rocket.fins])
  const peaks = useMemo(() => finPeaks(config, frames), [config, frames])
  const fins = finLoads(config, frame)
  const showHinges = run.physicsVersion >= 16 && fins.some((fin) => fin.active)
  const columns = showHinges ? 4 : 3
  const fixedReadings =
    run.physicsVersion >= 13 && (frame.finFlow || wake.size)
      ? airframe(config).blades.filter(
          ({ fin, key }) => !fin.freeform && (frame.finFlow?.[key]?.stalled || wake.has(key)),
        )
      : []
  if (!fins.length && !fixedReadings.length)
    return (
      <p className="note">
        {run.physicsVersion >= 13 && config.rocket.fins.length
          ? 'No fixed fins are stalled at this sample.'
          : 'This model has no Freeform Fin Sets.'}
      </p>
    )
  if (
    !wake.size &&
    !fixedReadings.length &&
    !fins.some((f) => f.active || f.overload || f.stalled || f.detached)
  )
    return (
      <p className="note">
        Fin control was off for this flight. For a new flight, select Manual or Waypoints under Guidance
        and enable a Freeform Fin Set.
      </p>
    )
  return (
    <table className="finTable" aria-label="Estimated fin loads">
      <thead>
        <tr>
          <th>Fin</th>
          <th>Angle</th>
          <th title="Signed steering force on this fin">Normal</th>
          {showHinges && (
            <th>
              Hinge
              {config.servo.model !== 'instant' && <small>Servo</small>}
            </th>
          )}
          <th>Peak</th>
        </tr>
      </thead>
      <tbody>
        {fins.map((fin, i) => {
          const peak = peaks[i]
          const peakTime = timeAtTick(frames, peak.time).toFixed(2)
          const name = labels.get(fin.id) + ' · ' + fin.index
          const status = finStatus(fin)
          const { overload } = fin
          const gone = unavailable(fin, frame)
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
                {wake.get(finKey(fin.id, fin.index))}
                {overload && (
                  <small className="finStatus">
                    Root {Math.abs(overload.moment).toPrecision(4)} / {overload.limit.toPrecision(4)} N·m
                  </small>
                )}
              </td>
              {fin.active ? (
                <>
                  <td>{gone ? '—' : signed(fin.angle, 1) + '°'}</td>
                  <td>{gone ? '—' : signed(fin.normal, 3) + ' N'}</td>
                  {showHinges && (
                    <td>{gone || fin.hingeMoment === undefined ? '—' : <HingeReading fin={fin} />}</td>
                  )}
                  <td>
                    {peak.peak ? (
                      <button
                        className="finPeak"
                        title={'View peak at ' + peakTime + ' s'}
                        aria-label={'View peak for ' + name + ' at ' + peakTime + ' s'}
                        onClick={() => seek(peak.time)}
                      >
                        {peak.peak.toFixed(3)} N <small>{peakTime} s</small>
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </>
              ) : (
                <td colSpan={columns}>No steering</td>
              )}
            </tr>
          )
        })}
        {fixedReadings.map(({ key, label, index }) => (
          <tr key={key}>
            <td>
              {label} · {index}
              {frame.finFlow?.[key]?.stalled && (
                <small className="finStatus">{finStatus(frame.finFlow[key])}</small>
              )}
              {wake.get(key)}
            </td>
            <td colSpan={columns}>Fixed</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function FinLog({ run, frame, seek }: FinLogProps) {
  const hasFreeform = run.config.rocket.fins.some((fin) => fin.freeform)
  const wake = wakeReadings(frame)
  return (
    <>
      <LoadSummary frame={frame} />
      <FinTable run={run} frame={frame} seek={seek} wake={wake} />
      {wake.size > 0 && (
        <p className="note">
          Wake shows estimated changes in local dynamic pressure (%) and flow angle (°) caused by
          upstream fins. A fin can be in a wake without stalling.
        </p>
      )}
      {hasFreeform ? (
        <p className="note">
          Max fin shows the largest steering force on one blade. Normal shows the signed steering force
          on each blade. Select a peak to inspect it. Roll loads assume opposing forces.{' '}
          {run.physicsVersion >= 7 &&
            'Stall shows how much of the fin’s aerodynamic response remains. Detached fins retain their peak reading. '}
          {run.physicsVersion >= 13 &&
            'Fixed fins can stall even with steering off. Only freeform fins can detach. '}
          {run.physicsVersion >= 8 &&
            'During overload, Root compares the bending moment with the estimated limit. Wind and rotation can overload a fin even with zero steering force. '}
          {run.physicsVersion >= 8 &&
            (finLossEnabled(run.config, run.physicsVersion)
              ? 'Fin loss was enabled for this flight. '
              : 'Overloads were recorded without detaching fins. ')}
          {run.physicsVersion >= 16 && run.config.control !== 'off' && (
            <>
              A positive hinge moment tends to increase the displayed fin angle.{' '}
              {run.config.servo.model === 'instant'
                ? 'Instant servos have no torque limit. '
                : 'Servo shows the magnitude of the hinge moment as a percentage of stall torque. '}
            </>
          )}
          Structural stress is outside this model.
        </p>
      ) : (
        run.physicsVersion >= 13 &&
        run.config.rocket.fins.length > 0 && (
          <p className="note">
            Fixed fins respond to airflow without steering. Stall shows how much of each fin’s
            aerodynamic response remains. These fins cannot detach in this simulation.
          </p>
        )
      )}
    </>
  )
}

function AxisReadings({ rows }: { rows: ReturnType<typeof axisReadings> }) {
  return (
    <span className="finAxes">
      <span className="finLegend">
        <span>Applied</span>
        <span>Target</span>
        <ChevronUp aria-hidden="true" />
      </span>
      {rows.map(({ axis, applied, requested, reason }) => {
        const percent = applied === undefined ? 'N/A' : signed(applied * 100, 0) + '%'
        const title = `${axis} · Applied ${percent} · Target ${signed(requested * 100, 0)}%`
        return (
          <span className="finAxis" key={axis} title={reason ? `${title} · ${reason}` : title}>
            <span>{axis}</span>
            <span className="finTrack" aria-hidden="true">
              {applied !== undefined && (
                <i
                  style={{
                    left: 50 + 50 * Math.min(0, applied) + '%',
                    width: Math.abs(applied) * 50 + '%',
                  }}
                />
              )}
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
  const wake = wakeReadings(frame)
  const { blades, selected } = airframe(run.config)
  const passive = wake.size ? blades.filter(({ fin, key }) => !selected(fin) && wake.has(key)) : []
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
            const showHinges =
              run.physicsVersion >= 16 && row.some((fin) => fin.hingeMoment !== undefined)
            return (
              <tr key={first.id}>
                <td>
                  {labels.get(first.id)}
                  {showHinges && (
                    <>
                      <small>Angle</small>
                      <small>Hinge N·m</small>
                      {run.config.servo.model !== 'instant' && <small>Servo</small>}
                    </>
                  )}
                </td>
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
                      {!unavailable(f, frame) && (
                        <>
                          {signed(f.normal, 3)} N<small>{signed(f.angle, 1)}°</small>
                          {showHinges && <HingeReading fin={f} compact />}
                          {wake.get(finKey(f.id, f.index))}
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
      {passive.map(({ label, key, index }) => (
        <div key={key} className="passiveWake">
          <span>
            {label} · {index}
          </span>
          {wake.get(key)}
        </div>
      ))}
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
  const display = rec.started ? frame : { ...frame, ...rec.controls }
  const target =
    !rec.started && run.config.control === 'manual'
      ? mixControls(run.config, rec.input)
      : (frame.servo?.target ?? display)
  const axes = angles ? undefined : axisReadings(run.config, display, target)
  return (
    <div className="liveFinLoads">
      {open && <LiveGrid run={run} frame={display} />}
      <button
        type="button"
        className="loadToggle"
        aria-label="Live fin loads"
        aria-description={
          angles
            ?.map(({ title }) => title)
            .join('. ')
            .replaceAll('°', ' degrees ')
            .replaceAll('′', ' arcminutes')
            .replaceAll('—', 'undefined') ||
          axes
            ?.map(({ reason }) => reason)
            .filter(Boolean)
            .join(' ') ||
          undefined
        }
        title={open ? 'Hide individual fin readings' : 'Show steering forces and angles for each fin'}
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
        {angles && <AngleReadings rows={angles} />}
        {axes && <AxisReadings rows={axes} />}
      </button>
    </div>
  )
}
