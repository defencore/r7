import { sampleWind } from './wind.ts'
import { sampleTime } from './clock.ts'
import { eventsBySample } from '../flight/events.ts'
import type { Config, FinAxes, Frame, Vec } from '../types.ts'
import { staticPressurePa } from '../flight/atmosphere.ts'
import { recordedRotation } from '../flight/motionReadings.ts'
import { CURRENT_PHYSICS, type PhysicsVersion } from './index.ts'
import { activeFlaps, airframe } from './airframe.ts'
import { finLossEnabled, missing } from './airflow.ts'
import { angleReadings } from './angles.ts'
import { motorProfile } from './motor.ts'
import { finLoads, loads } from './loads.ts'
import { hingePercent } from './outline.ts'
import { servoTorque } from './servo.ts'
import { finSetLabels } from './finLabels.ts'
import { finShift } from '../vehicle/finPositions.ts'

// User-supplied model and motor names are spreadsheet data, never formulas.
// Keep negative numeric measurements numeric and escape all text separately.
function field(raw: string) {
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  const prefix = /^[=+@\-＝＋＠－]/.test(text) ? "'" : ''
  return '"' + prefix + text.replace(/"/g, '""') + '"'
}
function value(n: number) {
  return Number.isFinite(n) ? String(+n.toFixed(7)) : ''
}
function xyz(v?: Vec) {
  return v ? [value(v.x), value(v.y), value(v.z)] : ['0', '0', '0']
}

// Small inertias and off-axis shifts need significant digits.
function precise(n?: number) {
  return n !== undefined && Number.isFinite(n) ? +n.toPrecision(10) : ''
}
const axes = ['pitch', 'yaw', 'roll'] as const
function bodyComponents(v?: FinAxes) {
  return axes.map((axis) => precise(v?.[axis]))
}

// The reference covers the intact airframe, before any per-step drag adjustments.
export function referenceDrag(config: Config, dragArea = airframe(config).dragArea) {
  const { cd, diameter } = config.rocket
  return {
    cd: cd ?? dragArea / (Math.PI * (diameter / 2) ** 2),
    source: cd === undefined ? 'geometry_estimate' : 'model_override',
  }
}

export function flightCsv(
  config: Config,
  frames: Frame[],
  version: PhysicsVersion = CURRENT_PHYSICS,
): Blob {
  const profile = motorProfile(config.motor)
  // Units are SI. As in OpenRocket imports, part names need not be unique.
  const parts = [...config.rocket.parts.map((p) => p.name), config.motor.name + ' motor']
  const geometry = airframe(config)
  const reference = referenceDrag(config, geometry.dragArea)
  const referenceCd = precise(reference.cd)
  const referenceSource = field(reference.source)
  const setLabels = finSetLabels(config.rocket.fins)
  const shifts = config.rocket.fins.map((fin) => finShift(config, fin))
  const hinges = geometry.hinges.map((h) => h.label + ' ' + h.index)
  const fixed = geometry.blades.filter((blade) => !blade.fin.freeform)
  const simulateLoss = version >= 7 && hinges.length ? +finLossEnabled(config, version) : ''
  const trailingEdge =
    version >= 12 ? +(config.trailingEdge !== false && !!activeFlaps(geometry, version)) : ''
  const header = [
    'time_s',
    'rocket',
    'motor',
    'phase',
    'events',
    'site_east_m',
    'site_north_m',
    'wind_speed_m_s',
    'wind_toward_deg',
    'east_m',
    'altitude_m',
    'south_m',
    'speed_m_s',
    'vx_m_s',
    'vy_m_s',
    'vz_m_s',
    'ax_m_s2',
    'ay_m_s2',
    'az_m_s2',
    'direction_x',
    'direction_y',
    'direction_z',
    'specific_g',
    'mass_kg',
    'thrust_N',
    'max_altitude_m',
    'on_guide',
    'passed_apogee',
    'drogue',
    'main',
    'landed',
    'control_mode',
    'pitch',
    'yaw',
    'roll',
    'bank_deg',
    'fin_limit_deg',
    'command_pct',
    'waypoints_passed',
    ...hinges.map((name) => name + ' [deg]'),
    'drag_x_N',
    'drag_y_N',
    'drag_z_N',
    'fin_x_N',
    'fin_y_N',
    'fin_z_N',
    ...parts.flatMap((name, i) => [`${i + 1}. ${name} [g]`, `${i + 1}. ${name} [N]`]),
    'axial_g',
    'lateral_g',
    'max_fin_normal_N',
    ...hinges.map((name) => name + ' normal [N]'),
    'airspeed_m_s',
    'curve_thrust_N',
    'impulse_N_s',
    'motor_total_impulse_N_s',
    'load_mass_kg',
    'servo_model',
    'servo_speed_deg_s',
    'command_delay_ms',
    'pitch_requested',
    'yaw_requested',
    'roll_requested',
    'manual_mode',
    'target_pitch_deg',
    'target_heading_deg',
    'target_roll_deg',
    'angle_step_arcmin',
    'cg_from_nose_m',
    ...axes.map((axis) => `inertia_${axis}_kg_m2`),
    ...axes.map((axis) => `torque_${axis}_N_m`),
    ...axes.map((axis) => `body_${axis}_rate_rad_s`),
    ...axes.map((axis) => `body_${axis}_accel_rad_s2`),
    'canopy_load_N',
    'drogue_torn',
    'main_torn',
    ...hinges.flatMap((name) => [name + ' stalled', name + ' detached', name + ' efficiency']),
    'site_latitude_deg',
    'site_longitude_deg',
    'site_altitude_m',
    'altitude_asl_m',
    'ground_enabled',
    'static_pressure_Pa',
    'rotation_speed_deg_s',
    'roll_rate_deg_s',
    'roll_accel_deg_s2',
    'cg_right_m',
    'cg_down_m',
    'inertia_pitch_yaw_kg_m2',
    'inertia_pitch_roll_kg_m2',
    'inertia_yaw_roll_kg_m2',
    'air_temperature_K',
    'air_density_kg_m3',
    'sound_speed_m_s',
    'mach',
    'dynamic_pressure_Pa',
    'drag_factor',
    'physics_version',
    'simulate_fin_loss',
    'trailing_edge_enabled',
    'contact_time_s',
    ...hinges.flatMap((name) => [name + ' root moment [N·m]', name + ' root limit [N·m]']),
    'crossflow_x_N',
    'crossflow_y_N',
    'crossflow_z_N',
    'center_of_mass_east_m',
    'center_of_mass_altitude_m',
    'center_of_mass_south_m',
    ...fixed.flatMap(({ label, index }) => [
      label + ' ' + index + ' stalled',
      label + ' ' + index + ' efficiency',
    ]),
    'servo_stall_torque_N_m',
    ...hinges.flatMap((name) => [
      name + ' hinge position [%]',
      name + ' hinge moment [N·m]',
      name + ' servo demand [%]',
    ]),
    ...geometry.blades.flatMap(({ label, index }) => [
      label + ' ' + index + ' wake pressure ratio',
      label + ' ' + index + ' wake angle [deg]',
    ]),
    ...config.rocket.fins.map((fin) => setLabels.get(fin.id) + ' shift [mm]'),
    'local_wind_speed_m_s',
    'wind_at_1km_m_s',
    'wind_gust_m_s',
    'rotation_substeps',
    'interval_drag_factor',
    'interval_airframe_cd',
    'reference_cd',
    'reference_cd_source',
  ]
  const chunks = ['\ufeff' + header.map(field).join(',') + '\r\n']
  const rocket = field(config.rocket.name),
    motor = field(config.motor.name)
  const mode = field(config.control)
  const angleMode = field('angle')
  const directMode = config.control === 'manual' ? field('fins') : ''
  const { model, speed, delayMs } = config.servo
  const servo = field(model)
  const stallTorque =
    version >= 16 && geometry.controlArea && model !== 'instant'
      ? precise(servoTorque(config.servo))
      : ''
  const pivots = geometry.hinges.map(({ fin }) => hingePercent(fin, config.hingePercent))
  const events = eventsBySample(frames, version)
  let chunk = ''
  for (const [index, f] of frames.entries()) {
    const air = version >= 10 ? f.air : undefined
    const offset = version >= 10 ? f.rotation?.offset : undefined
    const products = version >= 10 ? f.rotation?.products : undefined
    const pressure =
      air?.pressure ?? (version >= 4 ? staticPressurePa(config.siteAltitude + f.position.y) : undefined)
    const rotation = recordedRotation(frames, index, config.azimuth)
    const fins = finLoads(config, f)
    const request = f.servo?.target ?? f
    const aim = config.control === 'manual' ? f.aim : undefined
    const target = aim && angleReadings(aim)
    const row = [
      f.time.toFixed(2),
      rocket,
      motor,
      field(f.phase),
      field(events.get(f.time)?.join(' | ') ?? ''),
      config.siteEast,
      config.siteNorth,
      config.windSpeed,
      config.windAzimuth,
      ...xyz(f.position),
      value(f.speed),
      ...xyz(f.velocity),
      ...xyz(f.acceleration),
      ...xyz(f.direction),
      value(f.g),
      value(f.mass),
      value(f.thrust),
      value(f.apogee),
      +!!f.onGuide,
      +!!f.passedApogee,
      +f.drogue,
      +f.main,
      +f.landed,
      mode,
      value(f.pitch),
      value(f.yaw),
      value(f.roll),
      value(f.bank),
      value(config.finLimit),
      value(f.power * 100),
      f.waypoint,
      ...fins.map((fin) => value(fin.angle)),
      ...xyz(f.dragForce),
      ...xyz(f.steeringForce),
    ]
    for (const load of loads(config, f)) row.push(value(load.g), value(load.force))
    row.push(
      value(f.axialG),
      value(f.lateralG),
      value(f.maxFinLoad),
      ...fins.map((fin) => value(fin.normal)),
      value(f.airspeed),
      value(profile.thrustAt(sampleTime(f))),
      value(f.impulse),
      value(profile.totalImpulse),
      value(f.loadMass),
      servo,
      model === 'instant' ? '' : value(speed),
      model === 'delay' ? value(delayMs) : '0',
      value(request.pitch),
      value(request.yaw),
      value(request.roll),
      target ? angleMode : directMode,
      target ? value(target.pitch) : '',
      target?.heading == null ? '' : value(target.heading),
      target ? value(target.roll) : '',
      aim ? value(aim.stepMinutes) : '',
      f.rotation ? value(f.rotation.center) : '',
      ...bodyComponents(f.rotation?.inertia),
      ...bodyComponents(f.rotation?.torque),
      ...bodyComponents(f.rotation?.rate),
      ...bodyComponents(f.rotation?.acceleration),
      version >= 7 ? value(f.canopyLoad ?? 0) : '',
      version >= 7 ? +!!f.drogueTorn : '',
      version >= 7 ? +!!f.mainTorn : '',
    )
    // A legacy run has no evidence of flow or structural state at each hinge.
    for (const fin of fins) {
      if (version >= 7) row.push(+fin.stalled, +fin.detached, value(fin.efficiency))
      else row.push('', '', '')
    }
    row.push(
      config.siteLatitude,
      config.siteLongitude,
      value(config.siteAltitude),
      value(config.siteAltitude + f.position.y),
      +config.ground,
      pressure === undefined ? '' : value(pressure),
      rotation.rotationSpeed === undefined ? '' : value(rotation.rotationSpeed),
      rotation.rollRate === undefined ? '' : value(rotation.rollRate),
      rotation.rollAcceleration === undefined ? '' : value(rotation.rollAcceleration),
      precise(offset?.right),
      precise(offset?.down),
      precise(products?.pitchYaw),
      precise(products?.pitchRoll),
      precise(products?.yawRoll),
      precise(air?.temperature),
      precise(air?.density),
      precise(air?.soundSpeed),
      precise(air?.mach),
      precise(air?.dynamicPressure),
      precise(air?.dragFactor),
      version,
      simulateLoss,
      trailingEdge,
      precise(f.contactTime),
    )
    // Only overloads record root moments. A blank does not imply zero load.
    for (const fin of fins) {
      const overload = version >= 8 ? fin.overload : undefined
      row.push(precise(overload?.moment), precise(overload?.limit))
    }
    // fin_x/y/z_N remain the steering contribution. Fixed blades can stall
    // and contribute to crossflow without any steering command.
    if (version >= 13) row.push(...xyz(f.crossflow?.force))
    else row.push('', '', '')
    if (version >= 14 && f.centerOfMass) row.push(...xyz(f.centerOfMass))
    else row.push('', '', '')
    for (const { key } of fixed) {
      const flow = f.finFlow?.[key]
      if (version >= 13) row.push(+!!flow?.stalled, value(flow?.efficiency ?? 1))
      else row.push('', '')
    }
    row.push(stallTorque)
    for (const [i, fin] of fins.entries()) {
      // The detachment interval still carried a load. Later samples have no hinge.
      if (version < 16 || !fin.active || missing(f.finFlow?.[geometry.hinges[i].key], f.time)) {
        row.push('', '', '')
        continue
      }
      row.push(
        pivots[i],
        precise(fin.hingeMoment),
        fin.servoLoad === undefined ? '' : precise(fin.servoLoad * 100),
      )
    }
    // Wake is sampled over the preceding interval. The guide-exit sample
    // still describes constrained motion, even though it ends off the guide.
    const previous = frames[index - 1]
    const free =
      version >= 18 && f.time > 0 && !f.onPad && !f.onGuide && !previous?.onPad && !previous?.onGuide
    for (const { key } of geometry.blades) {
      if (!free || missing(f.finFlow?.[key], f.time)) {
        row.push('', '')
        continue
      }
      const wake = f.wake?.[key]
      row.push(precise(wake?.pressureRatio ?? 1), precise(wake?.angle ?? 0))
    }
    row.push(
      ...shifts,
      precise(sampleWind(config, f, version)),
      version >= 19 ? precise(config.windSpeedAt1km ?? config.windSpeed) : '',
      version >= 19 ? precise(config.windGust ?? 0) : '',
      version >= 19 ? (f.rotation?.substeps ?? 0) : '',
      precise(f.loadDragFactor),
      precise(f.loadCd),
      referenceCd,
      referenceSource,
    )
    chunk += row.join(',') + '\r\n'
    if (chunk.length >= 262144) {
      chunks.push(chunk)
      chunk = ''
    }
  }
  chunks.push(chunk)
  return new Blob(chunks, { type: 'text/csv;charset=utf-8' })
}
