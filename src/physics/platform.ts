import type { Config, Rocket } from '../types.ts'

// Rotating clearance about the tail, including the nozzle, fin roots and
// any swept trailing edges that extend aft of an imported body.
export function launchClearance(model: Rocket) {
  const r = model.diameter / 2
  let reach = 1.1 * r
  for (const fin of model.fins) {
    for (const [aft, span] of fin.points) {
      const overhang = Math.max(0, fin.offset + aft - model.length)
      reach = Math.max(reach, Math.hypot(r + Math.abs(span), overhang) + 0.08 * r)
    }
  }
  return reach + model.length * 0.012
}

export function platformHeight(model: Rocket, type: Config['launcher']) {
  if (type === 'air') return 0
  return Math.max(0.22 * model.length, launchClearance(model) + 0.115 * model.length)
}
