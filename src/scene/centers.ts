import type { Config, Frame } from '../types.ts'
import { airframe, withFlow } from '../physics/airframe.ts'
import { sampleTime } from '../physics/clock.ts'
import { normalFactor } from '../physics/compressibility.ts'
import { massProperties } from '../physics/inertia.ts'
import { dot, sub } from '../physics/vector.ts'
import type { View } from './camera.ts'

export type CenterView = Pick<View, 'showCG' | 'showCP'>
export const centerColors = { CG: '#1474ff', CP: '#ff3434' }
export type CenterMark = { label: keyof typeof centerColors; fromNose: number }

// Only the axial coordinate belongs on a ring. Use the end-of-frame mass
// center where available, including changes at the instant a blade is lost.
function gravityCenter(config: Config, frame: Frame) {
  if (frame.centerOfMass)
    return config.rocket.length - dot(sub(frame.centerOfMass, frame.position), frame.direction)
  return frame.rotation?.center ?? massProperties(config, frame.mass, sampleTime(frame)).center
}

// Display estimate for a small disturbance about neutral flight. Average
// R7's passive pitch and yaw responses so even an asymmetric model gets
// one ring. The drag contribution acts at dragCenter, the others at the
// surviving fin stations. Exclude control commands and parachutes.
function pressureCenter(config: Config, frame: Frame) {
  const base = airframe(config)
  if (!base.dragArea) return
  const shape = withFlow(base, frame.finFlow, undefined, frame.finReference, frame.wake)
  const lift = normalFactor(frame.air?.mach ?? 0)
  let weight = shape.dragArea * (frame.air?.dragFactor ?? 1)
  let moment = weight * shape.dragCenter
  for (const station of shape.stations) {
    const contribution = (station.pitchArea + station.yawArea) * lift
    moment += contribution * station.offset
    weight += contribution
  }
  if (weight > 0) return moment / weight
}

export function centerMarks(config: Config, frame: Frame, view: CenterView): CenterMark[] {
  const marks: CenterMark[] = []
  if (view.showCG) marks.push({ label: 'CG', fromNose: gravityCenter(config, frame) })
  if (view.showCP) {
    const cp = pressureCenter(config, frame)
    if (cp !== undefined) marks.push({ label: 'CP', fromNose: cp })
  }
  return marks
}
