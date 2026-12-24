import type { Config, Frame, Vec } from '../types.ts'
import { airframe } from './airframe.ts'
import { angleReadings } from './angles.ts'
import { motorProfile } from './motor.ts'
import { finLoads, loads } from './loads.ts'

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

export function flightCsv(config: Config, frames: Frame[]): Blob {
  const profile = motorProfile(config.motor)
  // Units are SI. As in OpenRocket imports, part names need not be unique.
  const parts = [...config.rocket.parts.map((p) => p.name), config.motor.name + ' motor']
  const hinges = airframe(config).hinges.map((h) => h.fin.name + ' ' + h.index)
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
    'site_latitude_deg',
    'site_longitude_deg',
    'site_altitude_m',
    'altitude_asl_m',
    'ground_enabled',
  ]
  const chunks = ['\ufeff' + header.map(field).join(',') + '\r\n']
  const rocket = field(config.rocket.name),
    motor = field(config.motor.name)
  const mode = field(config.control)
  const angleMode = field('angle')
  const directMode = config.control === 'manual' ? field('fins') : ''
  const { model, speed, delayMs } = config.servo
  const servo = field(model)
  let chunk = ''
  for (const f of frames) {
    const fins = finLoads(config, f)
    const request = f.servo?.target ?? f
    const aim = config.control === 'manual' ? f.aim : undefined
    const target = aim && angleReadings(aim)
    const row = [
      f.time.toFixed(2),
      rocket,
      motor,
      field(f.phase),
      field(f.events.join(' | ')),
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
      value(profile.thrustAt(f.time)),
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
      config.siteLatitude,
      config.siteLongitude,
      value(config.siteAltitude),
      value(config.siteAltitude + f.position.y),
      +config.ground,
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
