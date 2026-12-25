import type { Config, Frame, Vec } from '../types.ts'
import { gravity } from './airframe.ts'
import { DT } from './clock.ts'
import { add, dot, norm, scale, sub, turnTowards, unit, zero } from './vector.ts'

// Solve v + k*dt*|v|*v = u for the new air-relative velocity v. This implicit
// quadratic drag update cannot reverse the velocity, even on canopy opening.
function damp(u: Vec, k: number, dt: number) {
  return scale(u, 2 / (1 + Math.sqrt(1 + 4 * dt * k * norm(u))))
}

// On an open rail the guide cancels transverse motion, not the crosswind.
// Solve the axial component with the same implicit drag law as free flight.
function railDrag(axis: Vec, along: number, wind: Vec, k: number, mass: number, dt: number) {
  const breeze = dot(wind, axis)
  const transverse = sub(scale(axis, breeze), wind)
  const crossSpeed = norm(transverse)
  const initial = along - breeze
  // Each scalar drag solve bounds the magnitude from above. Start with
  // the tighter bound so a large drag-to-mass ratio also converges quickly.
  const factor = dt * k
  let axial =
    initial / Math.max(1 + factor * crossSpeed, (1 + Math.sqrt(1 + 4 * factor * Math.abs(initial))) / 2)
  for (let i = 0; i < 6; i++) {
    const speed = Math.hypot(axial, crossSpeed)
    if (!speed) break
    const residual = axial * (1 + factor * speed) - initial
    if (Math.abs(residual) < 1e-12) break
    axial -= residual / (1 + factor * (speed + (axial * axial) / speed))
  }
  const relative = add(scale(axis, axial), transverse)
  return { speed: axial + breeze, drag: scale(relative, -mass * k * norm(relative)) }
}

function attitude(previous: Frame, relative: Vec, burning: boolean): Vec {
  const speed = norm(relative)
  const target = unit(relative, previous.direction)
  if (!burning && dot(target, previous.direction) < -0.99) return target
  // Approximate weathercocking without instantaneous rotation at liftoff.
  const rate = Math.min(30, 0.065 * speed ** 2 + (burning ? 0 : 4))
  const old = Math.exp(-rate * DT)
  return unit(add(scale(previous.direction, old), scale(target, 1 - old)), previous.direction)
}

interface TranslationStep {
  config: Config
  prev: Frame
  physicsVersion: number
  dt: number
  onPad: boolean
  burning: boolean
  legacyAxes?: boolean
  mass: number
  thrust: number
  rho: number
  area: number
  wind: Vec
  flowVelocity: Vec
  events: string[]
}

// Integrate the linear velocity and displacement before rotating the body.
// The velocity change includes launcher reactions separately from drag.
export function advanceTranslation({
  config,
  prev,
  physicsVersion,
  dt,
  onPad,
  burning,
  legacyAxes,
  mass,
  thrust,
  rho,
  area,
  wind,
  flowVelocity,
  events,
}: TranslationStep) {
  const k = (0.5 * rho * area) / mass
  const applied = add(gravity, scale(prev.direction, thrust / mass))
  let velocity: Vec, dragForce: Vec
  let direction = prev.direction
  let onGuide = prev.onGuide
  let resting = false

  if (onGuide || onPad) {
    // A tube screens the vehicle from external wind until the tail clears.
    const along = dot(prev.velocity, direction) + dot(applied, direction) * dt
    const breeze = config.launcher === 'tube' || onPad ? 0 : dot(wind, direction)
    const rail =
      physicsVersion >= 13 && onGuide && config.launcher === 'rail' && (!onPad || along > 0)
        ? railDrag(direction, along, wind, k, mass, dt)
        : undefined
    const speed = rail
      ? rail.speed
      : config.launcher === 'tube'
        ? along
        : breeze + dot(damp(scale(direction, along - breeze), k, dt), direction)
    // Release along the launch axis. A horizontal free launch starts falling
    // immediately after release, even though it has no upward thrust.
    resting = onPad && (speed <= 0 || (physicsVersion < 4 && !onGuide && applied.y <= 0))
    velocity = resting ? zero() : onGuide ? scale(direction, speed) : scale(applied, dt)
    dragForce =
      resting || !onGuide ? zero() : (rail?.drag ?? scale(direction, ((speed - along) * mass) / dt))
    if (onPad && !resting) events.push('Liftoff')
  } else {
    const u = add(flowVelocity, scale(applied, dt))
    const relative = damp(u, k, dt)
    velocity = add(wind, relative)
    dragForce = scale(sub(relative, u), mass / dt)
    if (physicsVersion < 6 && !prev.main && !prev.drogue) {
      direction = attitude(prev, relative, burning)
      if (!legacyAxes)
        direction = turnTowards(prev.direction, direction, prev.referenceRight, Math.PI * dt)
    }
  }

  let position = add(prev.position, scale(add(prev.velocity, velocity), dt / 2))
  if (onGuide) {
    const travel = dot(position, direction) - prev.releaseAltitude * direction.y
    if (travel >= config.railLength) {
      onGuide = false
      events.push(config.launcher === 'tube' ? 'Tube exit' : 'Rail exit')
    } else if (physicsVersion >= 4 && !onPad && travel <= 0 && dot(velocity, direction) <= 0) {
      // A vehicle that rolls back cannot slide through the launcher floor.
      position = { x: 0, y: prev.releaseAltitude, z: 0 }
      velocity = zero()
      resting = true
      events.push('Guide rollback')
    }
  }
  return { position, velocity, dragForce, direction, onGuide, resting }
}
