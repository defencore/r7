import { useMemo, useState } from 'react'
import { ChartNoAxesCombined, Download, ListOrdered } from 'lucide-react'
import { DT, loads } from '../physics'
import { motorProfile } from '../physics/motor'
import { airframe } from '../physics/airframe'
import { angleReadings } from '../physics/angles'
import { flightCsv } from '../physics/csv'
import { clock } from '../flight/models'
import { formatSite } from '../flight/site'
import type { Recorder, Recording } from '../flight/recorder'
import type { Frame } from '../types'
import { Dialog, Select } from './Fields'
import { FlightChart, type Metric } from './FlightChart'
import { angleRows, FinLog, LoadSummary } from './FinLoads'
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
            {(['pitch', 'yaw', 'roll'] as const).map((axis) => (
              <tr key={axis}>
                <td>{axis[0].toUpperCase() + axis.slice(1)}</td>
                <td>{((sample.servo?.target[axis] ?? sample[axis]) * 100).toFixed(2)} %</td>
                <td>{(sample[axis] * 100).toFixed(2)} %</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

function MotorReadings({ run, sample }: { run: Recording; sample: Frame }) {
  const { config, frames } = run
  const { motor, rocket } = config
  const profile = motorProfile(motor)
  const stats = useMemo(() => {
    let delivered = 0,
      peakSpeed = 0,
      peakG = 0
    for (const frame of frames) {
      delivered += frame.thrust * DT
      peakSpeed = Math.max(peakSpeed, frame.speed)
      peakG = Math.max(peakG, frame.g)
    }
    return { delivered, peakSpeed, peakG }
  }, [frames, frames.length])
  const cd = airframe(config).dragArea / (Math.PI * (rocket.diameter / 2) ** 2)
  return (
    <>
      <div className="loadSummary">
        <span>
          Top speed <b>{stats.peakSpeed.toFixed(2)} m/s</b>
        </span>
        <span>
          Max altitude <b>{frames.at(-1)!.apogee.toFixed(2)} m</b>
        </span>
        <span>
          Peak load <b>{stats.peakG.toFixed(2)} g</b>
        </span>
      </div>
      <table aria-label="Motor and flight conditions">
        <tbody>
          <tr>
            <td>Motor</td>
            <td>
              {motor.manufacturer} {motor.name}
            </td>
          </tr>
          <tr>
            <td>Recorded / total impulse</td>
            <td>
              {stats.delivered.toFixed(2)} / {profile.totalImpulse.toFixed(2)} N·s
            </td>
          </tr>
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
          {config.launcher === 'air' && (
            <tr>
              <td>Air release</td>
              <td>
                {config.airAltitude} m · {config.airSpeed} m/s
              </td>
            </tr>
          )}
          <tr>
            <td>Wind</td>
            <td>
              {config.windSpeed.toFixed(1)} m/s toward {config.windAzimuth}°
            </td>
          </tr>
          <tr>
            <td>Body + fins Cd ({rocket.cd === undefined ? 'estimated' : 'override'})</td>
            <td>{cd.toFixed(3)}</td>
          </tr>
        </tbody>
      </table>
      <p className="note">
        At {clock(sample.time)}, curve thrust is {profile.thrustAt(sample.time).toFixed(2)} N. The thrust
        chart shows the mean over each 0.01 s interval. Speed is relative to the ground. Airspeed
        includes the effect of wind. G-load is the modeled accelerometer reading.
      </p>
    </>
  )
}

function download(run: Recording) {
  const url = URL.createObjectURL(flightCsv(run.config, run.frames))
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
              if (['Thrust', 'Impulse', 'Airspeed'].includes(next)) setTab('Flight data')
            }}
          />
          <div className="row logCursor">
            <b>
              {clock(time)} · {sample.phase}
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
            {['Events', 'Fin loads', 'Component loads', 'Flight data'].map((t) => (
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
                  <time>{clock(e.time)}</time>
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
          ) : tab === 'Component loads' ? (
            <>
              <LoadSummary frame={sample} />
              <table>
                <thead>
                  <tr>
                    <th>Component</th>
                    <th>Body g</th>
                    <th>Attachment force</th>
                  </tr>
                </thead>
                <tbody>
                  {loads(run.config, sample).map((part, i) => (
                    <tr key={i}>
                      <td>{part.name}</td>
                      <td>{part.g.toFixed(2)} g</td>
                      <td>{part.force.toFixed(3)} N</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="note">
                Body g is shared by all parts. Attachment force estimates the net load transferred by
                each component. See Fin loads for individual control surfaces. Bending, vibration and
                impact forces are excluded.
              </p>
            </>
          ) : (
            <>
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
                    ['Max fin load', sample.maxFinLoad, 'N'],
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
