import { memo, useEffect, useState, type ReactNode } from 'react'
import {
  Box,
  ChevronDown,
  ChevronRight,
  CirclePause,
  CirclePlay,
  Crosshair,
  Gamepad2,
  MapPin,
  MoveHorizontal,
  Plus,
  RotateCcw,
  Rocket,
  SlidersHorizontal,
  Trash2,
  Wind,
  X,
} from 'lucide-react'
import { Numeric, Parachute, Select, Slider, Thumbnail, Toggle } from './Fields'
import { balloon, compass, maxBalloonSpeed, motorMatches, type Target } from '../flight/models'
import { BalloonPlacement } from './BalloonPlacement'
import { formatSite } from '../flight/site'
import { pressureLabel } from '../flight/atmosphere'
import { PlaceName } from './PlaceName'
import { WindFields } from './WindFields'
import { motorProfile } from '../physics/motor'
import { finLossEnabled } from '../physics/airflow'
import { activeFlaps, airframe } from '../physics/airframe'
import { finSetLabels } from '../physics/finLabels'
import { FinSets } from './FinRouting'
import { FinPositions } from './FinPositions'
import type { CenterView } from '../scene/centers'
import { servoTorque } from '../physics/servo'
import type { Chute, Config, Motor, Vec } from '../types'
import type { Recorder, Recording } from '../flight/recorder'
import './siteLaunch.css'
import './motor.css'
import './servo.css'

type Update = (patch: Partial<Config>) => void
type SetupProps = {
  rec: Recorder
  view: CenterView
  motors: Motor[]
  targets: Target[]
  change: Update
  changeTargets: (t: Target[]) => void
  site: () => void
  library: () => void
  toggle: () => void
  reset: () => void
  hide: () => void
}

const grams = (kg: number) => +(kg * 1000).toFixed(2) + ' g'
const mm = (metres: number) => +(metres * 1000).toFixed(2)

const MotorDetails = memo(function MotorDetails({ config }: { config: Config }) {
  const { rocket, motor } = config
  const profile = motorProfile(motor)
  const loaded = rocket.dryMass + motor.mass
  const peak = +profile.peakThrust.toPrecision(6) + ' N'
  return (
    <>
      <details className="motorDetails">
        <summary title="Motor details">
          <span>
            Impulse <b>{+profile.totalImpulse.toPrecision(6)} N·s</b>
          </span>
          <span>
            Peak <b>{peak}</b>
          </span>
          <ChevronDown className="chevron" aria-hidden="true" />
        </summary>
        <dl>
          {[
            ['Motor', motor.manufacturer + ' ' + motor.name],
            ['Diameter × length', mm(motor.diameter) + ' × ' + mm(motor.length) + ' mm'],
            ['Burn duration', profile.burnTime + ' s'],
            ['Average thrust', +profile.averageThrust.toPrecision(6) + ' N'],
            ['Peak thrust', peak + ' at ' + profile.peakTime + ' s'],
            ['Propellant', grams(motor.propellant)],
            ['Loaded motor', grams(motor.mass)],
            ['Dry rocket', grams(rocket.dryMass)],
            ['Launch mass', grams(loaded)],
            ['Burnout mass', grams(loaded - motor.propellant)],
          ].map(([label, value]) => (
            <div className="row" key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </details>
      {rocket.motor && !motorMatches(rocket, motor) && (
        <p className="warning motorMismatch" role="status">
          Motor mismatch. {rocket.name} specifies {rocket.motorManufacturer} {rocket.motor}
          {rocket.motorDiameter && ` · Ø ${mm(rocket.motorDiameter)} mm`}
          {rocket.motorLength && ` · ${mm(rocket.motorLength)} mm long`}.
        </p>
      )}
    </>
  )
})

function Launcher({ config: c, change, site }: { config: Config; change: Update; site: () => void }) {
  return (
    <>
      <button className="outlined launchPoint" type="button" aria-haspopup="dialog" onClick={site}>
        <MapPin />
        <span>
          <span className="row">
            Launch point <PlaceName site={c} />
          </span>
          <small>{formatSite(c)}</small>
        </span>
        <ChevronRight />
      </button>
      <Select
        label="Launch type"
        options={[
          ['rail', 'Launch rail'],
          ['tube', 'Launch tube'],
          ['free', 'Free launch'],
          ['air', 'Air launch'],
        ]}
        value={c.launcher}
        change={(launcher) => change({ launcher })}
      />
      {(c.launcher === 'rail' || c.launcher === 'tube') && (
        <Numeric
          label={c.launcher === 'rail' ? 'Rail length' : 'Tube length'}
          unit="m"
          value={c.railLength}
          min={0.1}
          max={20}
          step={0.1}
          change={(railLength) => change({ railLength })}
        />
      )}
      {c.launcher === 'air' && (
        <>
          <Numeric
            label="Start altitude"
            unit="m"
            value={c.airAltitude}
            min={1}
            max={5000}
            change={(airAltitude) => change({ airAltitude })}
          />
          <Numeric
            label="Initial speed"
            unit="m/s"
            value={c.airSpeed}
            step={0.1}
            max={500}
            change={(airSpeed) => change({ airSpeed })}
          />
          <p className="note">
            Height above the field. Standard pressure at release is{' '}
            <b>{pressureLabel(c.siteAltitude + c.airAltitude)}</b>. Initial speed is along the rocket’s
            axis.
          </p>
        </>
      )}
      <Slider
        label="Launch angle"
        value={c.elevation}
        unit="°"
        min={0}
        max={90}
        change={(elevation) => change({ elevation })}
      />
      <Slider
        label="Azimuth"
        value={c.azimuth}
        unit="°"
        max={360}
        change={(azimuth) => change({ azimuth })}
      />
      <Toggle label="Ground surface" value={c.ground} change={(ground) => change({ ground })} />
      {!c.ground && (
        <p className="note">No surface or touchdown. Gravity and air resistance still apply.</p>
      )}
    </>
  )
}

function Canopy({ name, chute, change }: { name: string; chute: Chute; change: (c: Chute) => void }) {
  return (
    <div className="subgroup">
      <h4>{name}</h4>
      <Numeric
        label="Diameter"
        unit="m"
        value={chute.diameter}
        min={0.05}
        step={0.01}
        max={20}
        change={(diameter) => change({ ...chute, diameter })}
      />
      <Select
        label="Deploy"
        value={chute.trigger}
        options={[
          ['apogee', 'At apogee'],
          ['timer', 'On timer'],
          ['manual', 'On command'],
          ['altitude', 'On descent'],
        ]}
        change={(trigger) => change({ ...chute, trigger })}
      />
      {chute.trigger === 'timer' && (
        <Numeric
          label="After launch"
          unit="s"
          value={chute.time}
          step={0.1}
          max={600}
          change={(time) => change({ ...chute, time })}
        />
      )}
      {chute.trigger === 'altitude' && (
        <Numeric
          label="Below altitude"
          unit="m"
          value={chute.altitude}
          min={1}
          change={(altitude) => change({ ...chute, altitude })}
        />
      )}
    </div>
  )
}

function Recovery({ config: c, change }: { config: Config; change: Update }) {
  return (
    <>
      <Select
        label="Parachutes"
        options={[
          ['off', 'None'],
          ['single', 'Main only'],
          ['dual', 'Drogue + main'],
        ]}
        value={c.recovery}
        change={(recovery) =>
          change({ recovery, main: { ...c.main, trigger: recovery === 'dual' ? 'altitude' : 'apogee' } })
        }
      />
      {c.recovery === 'dual' && (
        <Canopy name="Drogue" chute={c.drogue} change={(drogue) => change({ drogue })} />
      )}
      {c.recovery !== 'off' && (
        <Canopy name="Main parachute" chute={c.main} change={(main) => change({ main })} />
      )}
      {c.recovery === 'dual' && (
        <p className="note">
          The main replaces the drogue. If both triggers fire together, only the main opens.
        </p>
      )}
    </>
  )
}

function ServoSettings({ run, change }: { run: Recording; change: Update }) {
  const { servo, finLimit } = run.config
  const mode = run.physicsVersion < 5 ? 'instant' : servo.model
  const travel = (2 * finLimit) / servo.speed
  return (
    <div className="subgroup servoSettings">
      <Select
        label="Servo model"
        options={[
          ['rate', 'Rate limited'],
          ['delay', 'Rate + delay'],
          ['instant', 'Instant'],
        ]}
        value={mode}
        change={(model) => change({ servo: { ...servo, model } })}
      />
      {mode === 'instant' ? (
        <p className="note">
          Fins follow commands immediately{run.physicsVersion >= 16 && ' without a torque limit'}.
        </p>
      ) : (
        <>
          <Slider
            label="Servo speed"
            value={servo.speed}
            unit="°/s"
            min={1}
            max={1800}
            change={(speed) => change({ servo: { ...servo, speed } })}
          />
          {mode === 'delay' && (
            <Slider
              label="Command delay"
              value={servo.delayMs}
              unit="ms"
              min={0}
              max={1000}
              step={10}
              change={(ms) => change({ servo: { ...servo, delayMs: Math.round(ms / 10) * 10 } })}
            />
          )}
          {run.physicsVersion >= 16 && (
            <>
              <Numeric
                label="Stall torque"
                value={servoTorque(servo)}
                unit="N·m"
                min={0.001}
                max={1000}
                step={0.001}
                change={(stallTorque) => change({ servo: { ...servo, stallTorque } })}
              />
              <p className="note">
                Each servo has this limit. An opposing load can slow or stop travel.
              </p>
            </>
          )}
          <div className="servoTiming">
            {mode === 'delay' && (
              <div className="row">
                <span>Delay before motion</span>
                <b>{servo.delayMs} ms</b>
              </div>
            )}
            <div className="row">
              <span>
                {run.physicsVersion >= 16 ? 'Unloaded travel' : 'Full travel'} · −{finLimit}° to +
                {finLimit}°
              </span>
              <b>≈ {travel < 1 ? Math.round(travel * 1000) + ' ms' : +travel.toFixed(2) + ' s'}</b>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function Guidance({ run, change }: { run: Recording; change: Update }) {
  const c = run.config
  const available = c.rocket.fins.filter((f) => f.freeform)
  const labels = finSetLabels(c.rocket.fins)
  const allowLoss = finLossEnabled(c, run.physicsVersion)
  const pairs = activeFlaps(airframe(c), run.physicsVersion)
  if (!available.length)
    return (
      <p className="note">
        This design has no Freeform Fin Sets. Choose a compatible model in the library to steer.
      </p>
    )
  const setPoints = (list: Vec[]) => change({ waypoints: list })
  return (
    <>
      <Select
        label="Control"
        options={[
          ['off', 'Unguided'],
          ['manual', 'Manual'],
          ['waypoints', 'Waypoints'],
        ]}
        value={c.control}
        change={(control) => change({ control })}
      />
      {c.control !== 'off' && (
        <>
          <Slider
            label="Fin limit (±)"
            unit="°"
            min={1}
            max={60}
            value={c.finLimit}
            change={(finLimit) => change({ finLimit })}
          />
          <ServoSettings run={run} change={change} />
          <FinSets config={c} sets={available} labels={labels} change={change} />
          {!!c.finIds.length && (
            <p className="note">
              The red line marks each hinge before launch. Move it from the nose side of the fin (0%) to
              the tail side (100%).{' '}
              {run.physicsVersion >= 16 && 'Its position affects the moment on the hinge.'}
            </p>
          )}
          {pairs && (
            <div>
              <Toggle
                label="Model as trailing edge"
                value={c.trailingEdge !== false}
                change={(trailingEdge) => change({ trailingEdge })}
              />
              {pairs.map(({ moving, fixed }) => (
                <p key={moving.id} className="note">
                  {labels.get(moving.id)} sits along the trailing edge of{' '}
                  {labels.get(fixed.fin.id) ?? fixed.fin.name}.{' '}
                  {c.trailingEdge === false
                    ? 'R7 treats the surfaces independently.'
                    : 'R7 estimates their combined effect. Only the rear surface moves.'}
                </p>
              ))}
            </div>
          )}
          {!c.finIds.length && (
            <p className="note warning">Select at least one set to enable steering.</p>
          )}
        </>
      )}
      {(c.control !== 'off' || run.physicsVersion >= 13) && (
        <div>
          <Toggle
            label="Simulate fin loss"
            value={allowLoss}
            change={(simulateFinLoss) => change({ simulateFinLoss })}
          />
          <p className="note">
            {allowLoss
              ? 'Overload can detach freeform fins. R7 uses an estimated limit.'
              : 'Overload warnings only. Fins stay attached. Loads and stalls still affect the simulation.'}
          </p>
        </div>
      )}
      {c.control === 'manual' && (
        <p className="note">
          Before launch, use the arrow keys to aim the launcher. In Fins mode, test W/S for pitch, A/D
          for yaw and Q/E for roll, even on the guide. After launch, the arrow keys also steer. In Angle
          hold, each tap moves the target one step. Number keys select fin power or step size.
        </p>
      )}
      {c.control === 'waypoints' && (
        <>
          <p className="note">
            Coordinates in meters from launch. Set east, altitude and north in flight order.
          </p>
          <div className="waypoints">
            <div className="point">
              <span>#</span>
              <span>East</span>
              <span>Alt.</span>
              <span>North</span>
            </div>
            {c.waypoints.map((wp, i) => (
              <div className="point" key={i}>
                <span>{i + 1}</span>
                {(['x', 'y', 'z'] as const).map((axis, j) => (
                  <Numeric
                    key={axis}
                    compact
                    label={'Point ' + (i + 1) + ' ' + ['east', 'altitude', 'north'][j]}
                    min={j === 1 ? 1 : -10000}
                    value={j === 2 ? -wp[axis] : wp[axis]}
                    change={(num) =>
                      setPoints(
                        c.waypoints.map((item, k) =>
                          i === k ? { ...item, [axis]: j === 2 ? -num : num } : item,
                        ),
                      )
                    }
                  />
                ))}
                <button
                  className="iconBtn"
                  aria-label={'Delete point ' + (i + 1)}
                  onClick={() => setPoints(c.waypoints.filter((_, k) => k !== i))}
                >
                  <X size={16} />
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="outlined"
            onClick={() =>
              setPoints([
                ...c.waypoints,
                { x: (c.waypoints.at(-1)?.x ?? 0) + 20, y: (c.waypoints.at(-1)?.y ?? 0) + 50, z: 0 },
              ])
            }
          >
            <Plus />
            Add waypoint
          </button>
        </>
      )}
    </>
  )
}

function SkyTargets({
  targets,
  change,
  launchHeight,
}: {
  targets: Target[]
  change: (t: Target[]) => void
  launchHeight: number
}) {
  return (
    <>
      {targets.map((a, i) => {
        const update = (patch: Partial<Target>) =>
          change(targets.map((t) => (t === a ? { ...a, ...patch } : t)))
        return (
          <div
            key={a.id}
            className="subgroup balloonTarget"
            role="group"
            aria-label={'Balloon ' + (i + 1)}
          >
            <div className="row">
              <h4>
                <i style={{ background: a.color }} />
                Balloon {i + 1}
              </h4>
              <button
                type="button"
                aria-label={'Remove balloon ' + (i + 1)}
                className="iconBtn"
                onClick={() => change(targets.filter((t) => t !== a))}
              >
                <Trash2 size={16} />
              </button>
            </div>
            <BalloonPlacement target={a} launchHeight={launchHeight} update={update} />
            <Select
              label="Movement"
              value={a.motion}
              options={[
                ['steady', 'Constant'],
                ['random', 'Random'],
              ]}
              change={(motion) => update({ motion })}
            />
            <Numeric
              label="Speed"
              unit="m/s"
              max={maxBalloonSpeed}
              value={a.speed}
              step={0.1}
              change={(speed) => update({ speed })}
            />
            <Numeric
              label="Travel bearing"
              unit="°"
              max={360}
              value={a.bearing}
              change={(bearing) => update({ bearing })}
            />
          </div>
        )
      })}
      <button
        type="button"
        className="outlined"
        onClick={() => change([...targets, balloon(targets.length)])}
      >
        <Plus />
        Add balloon
      </button>
      <p className="note">
        Balloons are 20 m tall. Altitude refers to the center. Set speed from 0 to {maxBalloonSpeed} m/s.
        Motion follows the simulation clock. Contact with the rocket pops a balloon and adds an event to
        the flight log.
      </p>
    </>
  )
}

export function Setup({
  site,
  rec,
  view,
  motors: catalogMotors,
  targets,
  change,
  changeTargets,
  library,
  toggle,
  reset,
  hide,
}: SetupProps) {
  const [open, setOpen] = useState<string[]>(() => {
    try {
      const items = JSON.parse(localStorage.getItem('r7.sections') ?? 'null')
      if (Array.isArray(items)) return items
    } catch {}
    return ['Launch setup']
  })
  useEffect(() => {
    try {
      localStorage.setItem('r7.sections', JSON.stringify(open))
    } catch {}
  }, [open])
  const c = rec.run.config
  const { started, playing, complete, reviewing } = rec
  const embedded = c.rocket.embeddedMotor
  const motors = started ? [c.motor] : embedded ? [embedded, ...catalogMotors] : catalogMotors
  function section(title: string, icon: ReactNode, body: ReactNode, status?: string) {
    const expanded = open.includes(title)
    return (
      <section className="setupGroup">
        <button
          type="button"
          className="groupHeader"
          onClick={(e) => {
            setOpen(expanded ? open.filter((x) => x !== title) : [...open, title])
            const el = e.currentTarget.parentElement!
            if (!expanded)
              requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
          }}
          aria-expanded={expanded}
        >
          {icon}
          <span>{title}</span>
          {!expanded && status && <small>{status}</small>}
          <ChevronDown className={'chevron' + (expanded ? ' up' : '')} />
        </button>
        {expanded && (
          <fieldset disabled={started} className="groupBody">
            {body}
          </fieldset>
        )}
      </section>
    )
  }
  const launchLabel = !started
    ? 'Launch'
    : playing
      ? 'Pause'
      : complete && !reviewing
        ? 'Replay'
        : 'Resume'
  return (
    <aside className="sidebar">
      <div className="setupScroll">
        <section className="modelGroup">
          <div className="row">
            <h3>
              <Box />
              Rocket model
            </h3>
            <button className="iconBtn hideSetup" aria-label="Close setup" onClick={hide}>
              <X />
            </button>
          </div>
          <button className="modelCard" onClick={library}>
            <Thumbnail rocket={c.rocket} />
            <span>
              <b>{c.rocket.name}</b>
              <small>
                {Math.round(c.rocket.length * 1000)} mm <i />{' '}
                {Math.round((c.rocket.dryMass + c.motor.mass) * 1000)} g
              </small>
            </span>
            <ChevronRight />
          </button>
          <fieldset disabled={started}>
            <Select
              label="Motor"
              value={c.motor.id}
              options={motors.map((m) => [
                m.id,
                m.manufacturer + ' ' + m.name + (m.id === embedded?.id ? ' · From .ork' : ''),
              ])}
              change={(id) => change({ motor: motors.find((m) => m.id === id)! })}
            />
          </fieldset>
          <MotorDetails config={c} />
        </section>
        {section(
          'Launch setup',
          <SlidersHorizontal />,
          <Launcher config={c} change={change} site={site} />,
          c.elevation + '° · ' + c.azimuth + '° ' + compass(c.azimuth),
        )}
        {section(
          'Field & wind',
          <Wind />,
          <>
            <button className="outlined" onClick={site}>
              <MapPin />
              Set launch point
            </button>
            <span className="note">{formatSite(c)}</span>
            <Numeric
              label="Field elevation"
              value={c.siteAltitude}
              unit="m"
              min={-500}
              max={9000}
              change={(siteAltitude) => change({ siteAltitude })}
            />
            <p className="note">
              Above sea level. Affects air density.
              <br />
              Standard pressure <b>{pressureLabel(c.siteAltitude)}</b>
            </p>
            <WindFields wind={c} change={change} />
            <p className="note">
              Wind blows toward {compass(c.windAzimuth)}. Bearings run clockwise from north.
            </p>
          </>,
          c.windSpeedAt1km !== undefined || c.windGust
            ? 'Variable ' + compass(c.windAzimuth)
            : c.windSpeed + ' m/s ' + compass(c.windAzimuth),
        )}
        {section(
          'Recovery',
          <Parachute />,
          <Recovery config={c} change={change} />,
          { off: 'Off', single: 'Single', dual: 'Dual' }[c.recovery],
        )}
        {c.rocket.fins.length > 0 &&
          section(
            'Fin positions',
            <MoveHorizontal />,
            <FinPositions key={c.rocket.id} config={c} frame={rec.frame} view={view} change={change} />,
            c.finShiftMm ? Object.keys(c.finShiftMm).length + ' moved' : 'Original',
          )}
        {section(
          'Guidance',
          <Gamepad2 />,
          <Guidance run={rec.run} change={change} />,
          { off: 'Off', manual: 'Manual', waypoints: 'Waypoints' }[c.control],
        )}
        {section(
          'Sky targets',
          <Crosshair />,
          <SkyTargets
            targets={targets}
            change={changeTargets}
            launchHeight={rec.run.frames[0].position.y}
          />,
          String(targets.length),
        )}
      </div>
      <div className="actions">
        {started && (
          <button
            className="outlined newFlight"
            onClick={reset}
            title="New flight"
            aria-label="New flight"
          >
            <RotateCcw size={19} />
            {complete && !reviewing ? 'New flight' : null}
          </button>
        )}
        <button className="launch" aria-label={launchLabel} onClick={toggle}>
          {started ? playing ? <CirclePause /> : <CirclePlay /> : <Rocket />}
          {launchLabel}
          {!started && <kbd aria-hidden="true">Space</kbd>}
        </button>
      </div>
    </aside>
  )
}
