import { RecordedFlow } from './RecordedFlow'
import { FlowDemo } from './FlowDemo'
import { FlexPanel } from './FlexPanel'
import { sampleWind } from '../physics/wind'
import { sampleTime, timeAtTick } from '../physics/clock'
import { useMemo, useState } from 'react'
import { ChartNoAxesCombined, Download, ListOrdered } from 'lucide-react'
import { DT } from '../physics'
import { servoTorque } from '../physics/servo'
import { motorProfile } from '../physics/motor'
import { finSetLabels } from '../physics/finLabels'
import { finShift } from '../vehicle/finPositions'
import { angleReadings } from '../physics/angles'
import { flightCsv, referenceDrag } from '../physics/csv'
import { clock } from '../flight/models'
import { axisReadings } from '../flight/axisReadings'
import { formatSite } from '../flight/site'
import type { Recorder, Recording } from '../flight/recorder'
import type { Frame } from '../types'
import { Dialog, Select } from './Fields'
import { FlightChart, type Metric } from './FlightChart'
import { angleRows, FinLog } from './FinLoads'
import { ComponentLoads } from './ComponentLoads'
import { pressureLabel } from '../flight/atmosphere'
import { cgOffsetMm, recordedRotation } from '../flight/motionReadings'
import './servo.css'

function AttitudeReadings({ sample }: { sample: Frame }) {
  if (!sample.aim) return null
  const rows = angleRows(angleReadings(sample), angleReadings(sample.aim))
  const minutes = sample.aim.stepMinutes
  const step = minutes % 60 === 0 ? minutes / 60 + '°' : minutes + '′'
  return (
    <table aria-label="Manual angle control">
      <thead>
        <tr>
          <th>Attitude · {step} step</th>
          <th>Actual</th>
          <th>Target</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ label, current, requested }) => (
          <tr key={label}>
            <td>{label}</td>
            <td>{current}</td>
            <td>{requested}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function ServoReadings({ run, sample }: { run: Recording; sample?: Frame }) {
  const { control, finIds, servo } = run.config
  if (control === 'off' || !finIds.length) return null
  const mode = run.physicsVersion < 5 ? 'instant' : servo.model
  const model = { instant: 'Instant', rate: 'Rate limited', delay: 'Rate + delay' }[mode]
  return (
    <>
      <div className="servoTiming recordedServo" role="group" aria-label="Recorded servo settings">
        <span>
          Servo model <b>{model}</b>
        </span>
        {mode !== 'instant' && (
          <span>
            Servo speed <b>{servo.speed} °/s</b>
          </span>
        )}
        {run.physicsVersion >= 16 && mode !== 'instant' && (
          <span>
            Stall torque <b>{servoTorque(servo)} N·m</b>
          </span>
        )}
        {mode === 'delay' && (
          <span>
            Command delay <b>{servo.delayMs} ms</b>
          </span>
        )}
      </div>
      {sample && (
        <table aria-label="Servo response">
          <thead>
            <tr>
              <th>Control</th>
              <th>Requested</th>
              <th>Applied</th>
            </tr>
          </thead>
          <tbody>
            {axisReadings(run.config, sample).map(({ axis, requested, applied, reason }) => (
              <tr key={axis}>
                <td>{axis[0].toUpperCase() + axis.slice(1)}</td>
                <td>{(requested * 100).toFixed(2)} %</td>
                <td title={reason} aria-label={reason}>
                  {applied === undefined ? 'N/A' : (applied * 100).toFixed(2) + ' %'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

function SampleReadings({ run, sample }: { run: Recording; sample: Frame }) {
  const { config, frames } = run
  const rotation = recordedRotation(frames, Math.round(sample.time / DT), config.azimuth)
  const { air } = sample
  const rate = (n: number | undefined, unit: string) =>
    n === undefined ? '—' : Number(n.toFixed(2)).toFixed(2) + ' ' + unit
  const readings = air
    ? [
        ['Static pressure', (air.pressure / 100).toFixed(2) + ' hPa'],
        ['Dynamic pressure', air.dynamicPressure.toFixed(1) + ' Pa'],
        ['Mach', air.mach.toFixed(3)],
        ['Drag factor', air.dragFactor.toFixed(3) + '×'],
        ['Temperature', air.temperature.toFixed(2) + ' K'],
        ['Air density', air.density.toPrecision(4) + ' kg/m³'],
        ['Speed of sound', air.soundSpeed.toFixed(2) + ' m/s'],
        ['Airspeed', sample.airspeed.toFixed(2) + ' m/s'],
      ]
    : [
        [
          'Static pressure',
          run.physicsVersion >= 4
            ? pressureLabel(config.siteAltitude + sample.position.y)
            : 'No ASL data',
        ],
      ]
  if (run.physicsVersion >= 19) {
    readings.push(['Local wind', rate(sampleWind(config, sample, run.physicsVersion), 'm/s')])
    readings.push(['Rotation substeps', String(sample.rotation?.substeps ?? 0)])
  }
  if (sample.loadCd !== undefined) readings.push(['Interval airframe Cd', rotationValue(sample.loadCd)])
  if (sample.loadDragFactor !== undefined)
    readings.push(['Interval drag factor', sample.loadDragFactor.toFixed(3) + '×'])
  readings.push(
    ['Angular speed', rate(rotation.rotationSpeed, '°/s')],
    ['Roll rate', rate(rotation.rollRate, '°/s')],
    ['Roll acceleration', rate(rotation.rollAcceleration, '°/s²')],
  )
  const shift = cgOffsetMm(sample)
  if (shift !== undefined) readings.push(['CG offset', rotationValue(shift) + ' mm'])
  return (
    <section className="sampleReadings" aria-label="Atmosphere and recorded rotation">
      <dl>
        {readings.map(([name, reading]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{reading}</dd>
          </div>
        ))}
      </dl>
      <p>
        {air
          ? 'Mach compares airspeed to the local speed of sound. R7 estimates how Mach changes drag and fin response.'
          : 'Standard atmosphere at the selected height.'}{' '}
        {run.physicsVersion >= 19
          ? 'Angular speed includes all rotation substeps. Interval Cd includes the Mach adjustment and fin effects for the preceding step. It excludes canopy drag.'
          : 'Rotation is measured between recorded poses.'}{' '}
        Rates need two samples and acceleration needs three.
      </p>
    </section>
  )
}

// Preserve small moments and inertias while keeping each axis legible on narrow screens.
function rotationValue(n: number) {
  if (!Number.isFinite(n)) return '—'
  if (Math.abs(n) < 1e-12) return '0'
  if (Math.abs(n) < 0.001 || Math.abs(n) >= 100000) return n.toExponential(2)
  return String(Number(n.toPrecision(4)))
}

function RotationReadings({ sample, version }: { sample: Frame; version: number }) {
  const { rotation } = sample
  if (!rotation) return null
  const degrees = 180 / Math.PI
  const { offset, products, inertia } = rotation
  const shift = []
  if (offset?.right)
    shift.push(
      rotationValue(Math.abs(offset.right) * 1000) + (offset.right > 0 ? ' mm right' : ' mm left'),
    )
  if (offset?.down)
    shift.push(rotationValue(Math.abs(offset.down) * 1000) + (offset.down > 0 ? ' mm down' : ' mm up'))
  const tensor =
    products &&
    ([
      ['Pitch', inertia.pitch, products.pitchYaw, products.pitchRoll],
      ['Yaw', products.pitchYaw, inertia.yaw, products.yawRoll],
      ['Roll', products.pitchRoll, products.yawRoll, inertia.roll],
    ] as const)
  const rows = [
    ['Net torque', 'N·m', rotation.torque, 1],
    ...(tensor ? [] : [['Inertia', 'kg·m²', inertia, 1] as const]),
    ['Rate', '°/s', rotation.rate, degrees],
    ['Acceleration', '°/s²', rotation.acceleration, degrees],
  ] as const
  return (
    <section className="rotationReadings">
      <table aria-label="Rotational dynamics">
        <caption>
          <strong>Rotational dynamics</strong>
          <span>
            Center of mass {rotationValue(rotation.center)} m from the nose
            {offset && ' · ' + (shift.join(' · ') || 'on axis')}
          </span>
        </caption>
        <thead>
          <tr>
            <th scope="col">Body axes</th>
            <th scope="col">Pitch</th>
            <th scope="col">Yaw</th>
            <th scope="col">Roll</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, unit, values, factor]) => (
            <tr key={name}>
              <th scope="row">
                {name} <span>{unit}</span>
              </th>
              {(['pitch', 'yaw', 'roll'] as const).map((axis) => (
                <td key={axis}>{rotationValue(values[axis] * factor)}</td>
              ))}
            </tr>
          ))}
        </tbody>
        {tensor && (
          <tbody>
            <tr>
              <th scope="rowgroup" colSpan={4}>
                Inertia tensor <span>kg·m²</span>
              </th>
            </tr>
            {tensor.map(([axis, pitch, yaw, roll]) => (
              <tr key={axis}>
                <th scope="row">{axis}</th>
                <td>{rotationValue(pitch)}</td>
                <td>{rotationValue(yaw)}</td>
                <td>{rotationValue(roll)}</td>
              </tr>
            ))}
          </tbody>
        )}
      </table>
      <p>
        {version < 19
          ? 'Legacy rate limits can affect the reported torque. '
          : 'Net torque is averaged over the rotation substeps. '}
        Rates are sampled at the end of each step. Inertia uses the step’s mean mass.{' '}
        {tensor && 'A detached fin leaves the mass calculation on the next step. '}Acceleration is
        averaged over the step. Positive pitch tilts the nose down, positive yaw turns it right and
        positive roll is clockwise as seen from the tail.
      </p>
    </section>
  )
}

function MotorReadings({ run, sample }: { run: Recording; sample: Frame }) {
  const { config, frames } = run
  const { motor, rocket } = config
  const labels = finSetLabels(rocket.fins)
  const profile = motorProfile(motor)
  const last = frames.at(-1)!
  const sampleLabel =
    sample.contactTime === undefined ? clock(sample.time) : sample.contactTime.toFixed(4) + ' s'
  const stats = useMemo(() => {
    let peakSpeed = 0,
      peakG = 0
    for (const frame of frames) {
      peakSpeed = Math.max(peakSpeed, frame.speed)
      peakG = Math.max(peakG, frame.g)
    }
    return { peakSpeed, peakG }
  }, [frames, frames.length])
  const { cd, source } = referenceDrag(config)
  return (
    <>
      <div className="loadSummary">
        <span>
          Top speed <b>{stats.peakSpeed.toFixed(2)} m/s</b>
        </span>
        <span>
          Max altitude <b>{last.apogee.toFixed(2)} m</b>
        </span>
        <span>
          Peak load <b>{stats.peakG.toFixed(2)} g</b>
        </span>
      </div>
      <table aria-label="Motor and flight conditions">
        <tbody>
          <tr>
            <td>Flight model</td>
            <td>
              {rocket.name} · Physics v{run.physicsVersion}
            </td>
          </tr>
          {config.finShiftMm && (
            <tr>
              <td>Fin positions</td>
              <td>
                {rocket.fins.map((fin) => {
                  const mm = finShift(config, fin)
                  return (
                    <div key={fin.id}>
                      {labels.get(fin.id)} · {+(fin.offset * 1000).toFixed(2)} mm from nose
                      {mm !== 0 && ' (' + (mm > 0 ? '+' : '') + mm + ' mm)'}
                    </div>
                  )
                })}
              </td>
            </tr>
          )}
          <tr>
            <td>Motor</td>
            <td>
              {motor.manufacturer} {motor.name}
            </td>
          </tr>
          <tr>
            <td>Recorded / total impulse</td>
            <td>
              {last.impulse.toFixed(2)} / {profile.totalImpulse.toFixed(2)} N·s
            </td>
          </tr>
          {sample.centerOfMass && (
            <tr>
              <td>Center of mass altitude</td>
              <td>{sample.centerOfMass.y.toFixed(3)} m above field</td>
            </tr>
          )}
          {last.contactTime !== undefined && (
            <tr>
              <td>Touchdown</td>
              <td>{last.contactTime.toFixed(4)} s</td>
            </tr>
          )}
          <tr>
            <td>Curve peak</td>
            <td>
              {profile.peakThrust.toFixed(2)} N at {profile.peakTime} s
            </td>
          </tr>
          <tr>
            <td>Launch point</td>
            <td>{formatSite(config)}</td>
          </tr>
          <tr>
            <td>Launch</td>
            <td>
              {config.launcher} · {config.elevation}° elevation · {config.azimuth}° azimuth
            </td>
          </tr>
          <tr>
            <td>Field elevation</td>
            <td>
              {config.siteAltitude} m ASL · {config.ground ? 'Ground on' : 'Ground off'}
            </td>
          </tr>
          {run.physicsVersion >= 4 && (
            <tr>
              <td>Altitude at {sampleLabel}</td>
              <td>
                {sample.position.y.toFixed(2)} m relative to field ·{' '}
                {(sample.position.y + config.siteAltitude).toFixed(2)} m ASL
              </td>
            </tr>
          )}
          {config.launcher === 'air' && (
            <tr>
              <td>Air release</td>
              <td>
                {config.airAltitude} m above field · {config.airSpeed} m/s
              </td>
            </tr>
          )}
          <tr>
            <td>Wind</td>
            <td>
              {config.windSpeed.toFixed(1)} m/s toward {config.windAzimuth}°
              {run.physicsVersion >= 19 &&
                config.windSpeedAt1km !== undefined &&
                ' · ' + config.windSpeedAt1km.toFixed(1) + ' m/s at 1 km'}
              {run.physicsVersion >= 19 &&
                !!config.windGust &&
                ' · gusts up to ±' + config.windGust.toFixed(1) + ' m/s'}
            </td>
          </tr>
          <tr>
            <td>Reference Cd</td>
            <td>
              {Number(cd.toPrecision(6))} ·{' '}
              {source === 'geometry_estimate' ? 'Geometry estimate' : 'Model override'}
            </td>
          </tr>
        </tbody>
      </table>
      <p className="note">
        Reference Cd covers the intact body and fins.
        {sample.air && ' The drag factor scales this low-speed value.'}
        {run.physicsVersion >= 18 && ' R7 estimates fin stall and wake effects separately.'}
      </p>
      <p className="note">
        At {sampleLabel}, curve thrust is {profile.thrustAt(sampleTime(sample)).toFixed(2)} N. The thrust
        chart shows the mean over each interval. Speed is relative to the ground. Airspeed includes the
        effect of wind. G-load is the modeled accelerometer reading.
        {config.launcher === 'air' && ' The initial 0 g is a reference before the first interval.'}
      </p>
    </>
  )
}

function download(run: Recording) {
  const url = URL.createObjectURL(flightCsv(run.config, run.frames, run.physicsVersion))
  const el = document.createElement('a')
  el.href = url
  el.download = 'R7-flight-' + run.id + '.csv'
  el.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export function Log({ rec, close, update }: { rec: Recorder; close: () => void; update: () => void }) {
  const [tab, setTab] = useState('Events')
  const [metric, setMetric] = useState<Metric>('Overview')
  const choices = [...(rec.started ? [rec.run] : []), ...rec.saved.filter((r) => r !== rec.run)]
  const [run, setRun] = useState(choices[0])
  const [time, setTime] = useState(rec.started ? rec.frame.time : (choices[0]?.frames.at(-1)?.time ?? 0))
  const sample = run?.frames[Math.round(time / DT)] ?? run?.frames[0]
  return (
    <Dialog title="Flight log" icon={<ChartNoAxesCombined />} close={close} wide>
      {!run ? (
        <div className="emptyLog">
          <ListOrdered />
          <h3>No flights recorded yet</h3>
          <p>
            Launch a rocket to record its path, events and component loads at 100 samples per second.
          </p>
          <button className="primary" onClick={close}>
            Back to simulator
          </button>
        </div>
      ) : (
        <>
          <div className="logHeading">
            <Select
              label="Recorded flight"
              compact
              value={String(run.id)}
              change={(id) => {
                const recording = choices.find((r) => r.id === Number(id))!
                setRun(recording)
                if (recording.physicsVersion < 10 && (metric === 'Mach' || metric === 'CG offset'))
                  setMetric('Overview')
                setTime(recording.frames.at(-1)!.time)
              }}
              options={choices.map((r) => [
                String(r.id),
                '#' + r.id + ' · ' + r.config.rocket.name + ' · ' + r.config.motor.name,
              ])}
            />
            <button className="outlined" onClick={() => download(run)}>
              <Download />
              Export CSV
            </button>
          </div>
          <FlightChart
            run={run}
            time={time}
            onSeek={setTime}
            metric={metric}
            setMetric={(next) => {
              setMetric(next)
              if (next === 'Max fin') setTab('Fin loads')
              if (
                [
                  'Thrust',
                  'Impulse',
                  'Airspeed',
                  'Pressure',
                  'Mach',
                  'CG offset',
                  'Rotation',
                  'Roll rate',
                ].includes(next)
              )
                setTab('Flight data')
            }}
          />
          <div className="row logCursor">
            <b>
              {clock(sampleTime(sample))} · {sample.phase}
            </b>
            <button
              className="primary"
              onClick={() => {
                rec.open(run, time)
                update()
                close()
              }}
            >
              View in simulator
            </button>
          </div>
          <div className="tabs loadTabs">
            {['Events', 'Fin loads', 'Component loads', 'Flight data', 'Flex', 'Flow'].map((t) => (
              <button
                key={t}
                aria-pressed={t === tab}
                onClick={() => {
                  setTab(t)
                  if (t === 'Fin loads') setMetric('Max fin')
                  if (t === 'Component loads') setMetric('G-load')
                }}
              >
                {t}
              </button>
            ))}
          </div>
          {tab === 'Events' ? (
            <div className="events">
              {run.events.map((e, i) => (
                <button
                  className={time === e.time ? 'selected' : ''}
                  key={i}
                  onClick={() => setTime(e.time)}
                >
                  <time>{clock(timeAtTick(run.frames, e.time))}</time>
                  {e.label}
                </button>
              ))}
              {!run.events.length && <p>Waiting for ignition.</p>}
            </div>
          ) : tab === 'Fin loads' ? (
            <>
              <ServoReadings run={run} />
              <FinLog run={run} frame={sample} seek={setTime} />
            </>
          ) : tab === 'Flow' ? (
            <>
              <FlowDemo key={run.id} run={run} sample={sample} />
              <RecordedFlow run={run} sample={sample} />
            </>
          ) : tab === 'Flex' ? (
            <FlexPanel key={run.id} run={run} index={Math.round(sample.time / DT)} seek={setTime} />
          ) : tab === 'Component loads' ? (
            <ComponentLoads run={run} sample={sample} seek={setTime} />
          ) : (
            <>
              <SampleReadings run={run} sample={sample} />
              <RotationReadings version={run.physicsVersion} sample={sample} />
              <MotorReadings run={run} sample={sample} />
              <AttitudeReadings sample={sample} />
              <ServoReadings run={run} sample={sample} />
              <table aria-label="Selected flight sample">
                <tbody>
                  {[
                    ['Mean thrust', sample.thrust, 'N'],
                    ['Impulse to cursor', sample.impulse, 'N·s'],
                    ['Mass', sample.mass * 1000, 'g'],
                    ['Altitude', sample.position.y, 'm'],
                    ['East', sample.position.x, 'm'],
                    ['North', -sample.position.z, 'm'],
                    ['Speed', sample.speed, 'm/s'],
                    ['Airspeed', sample.airspeed, 'm/s'],
                    ['Vertical speed', sample.velocity.y, 'm/s'],
                    [
                      'Pitch',
                      (Math.asin(Math.max(-1, Math.min(1, sample.direction.y))) * 180) / Math.PI,
                      '°',
                    ],
                    ['G-load', sample.g, 'g'],
                    ['Axial load', sample.axialG, 'g'],
                    ['Lateral load', sample.lateralG, 'g'],
                    ['Max fin steering force', sample.maxFinLoad, 'N'],
                    ...(sample.canopyLoad === undefined
                      ? []
                      : [['Canopy load', sample.canopyLoad, 'N']]),
                    [sample.aim ? 'Accumulated roll' : 'Roll angle', sample.bank, '°'],
                    ['Fin limit', run.config.finLimit, '°'],
                    ['Fin input level', sample.power * 100, '%'],
                  ].map(([name, n, unit]) => (
                    <tr key={name}>
                      <td>{name}</td>
                      <td>
                        {Number(n).toFixed(unit === 'N' ? 3 : 2)} {unit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <p className="note">
            R7 keeps the current flight and up to five previous recordings in this browser. Export a CSV
            to keep a separate copy.
          </p>
        </>
      )}
    </Dialog>
  )
}
