import type { Motor } from '../types.ts'

// Cumulative trapezoids keep total impulse independent of the flight timestep,
// even if a narrow peak lies completely between two simulation samples.
function tabulate(motor: Motor) {
  const curve: [number, number][] = motor.curve[0][0] > 0 ? [[0, 0], ...motor.curve] : motor.curve
  const sums = [0]
  let peakIndex = 0
  let burnTime = 0
  for (let i = 1; i < curve.length; ++i) {
    const [t0, f0] = curve[i - 1]
    const [t1, f1] = curve[i]
    sums.push(sums[i - 1] + ((t1 - t0) * (f0 + f1)) / 2)
    if (f1 > curve[peakIndex][1]) peakIndex = i
    // Retain pauses between pulses but skip redundant zero samples after burnout.
    if (f0 > 0 || f1 > 0) burnTime = t1
  }
  const [peakTime, peakThrust] = curve[peakIndex]
  const [legacyBurnTime, finalThrust] = curve[curve.length - 1]
  const totalImpulse = sums[sums.length - 1]

  function segment(t: number) {
    let i = 0,
      j = curve.length - 1
    while (j - i > 1) {
      const mid = (i + j) >> 1
      if (curve[mid][0] <= t) i = mid
      else j = mid
    }
    return i
  }

  // Instantaneous curve reading, distinct from the integrator's interval mean.
  function thrustAt(t: number) {
    if (t < 0 || t > burnTime) return 0
    if (t === legacyBurnTime) return finalThrust
    const i = segment(t)
    const [t0, f0] = curve[i]
    const [t1, f1] = curve[i + 1]
    return f0 + (f1 - f0) * ((t - t0) / (t1 - t0))
  }

  function impulse(t: number) {
    if (t >= burnTime) return totalImpulse
    if (t <= 0) return 0
    const i = segment(t)
    const [t0, f0] = curve[i]
    const [t1, f1] = curve[i + 1]
    const slope = (f1 - f0) / (t1 - t0)
    return sums[i] + (t - t0) * (f0 + (slope * (t - t0)) / 2)
  }

  function sampled(values: number[], t: number) {
    if (t <= motor.curve[0][0]) return values[0]
    if (t >= legacyBurnTime) return values[values.length - 1]
    const index = segment(t)
    const i = index - (curve.length - motor.curve.length)
    const fraction = (t - curve[index][0]) / (curve[index + 1][0] - curve[index][0])
    return values[i] + (values[i + 1] - values[i]) * fraction
  }

  return {
    burnTime,
    legacyBurnTime,
    totalImpulse,
    averageThrust: burnTime > 0 ? totalImpulse / burnTime : 0,
    peakThrust,
    peakTime,
    thrustAt,
    impulse,
    massAt: (i: number, time?: number) =>
      motor.massSamples && time !== undefined
        ? sampled(motor.massSamples, time)
        : motor.mass - motor.propellant * (totalImpulse > 0 ? i / totalImpulse : 0),
    centerAt: (time: number) => (motor.cgSamples ? sampled(motor.cgSamples, time) : motor.length / 2),
  }
}

const cache = new WeakMap<Motor, ReturnType<typeof tabulate>>()

export function motorProfile(motor: Motor) {
  const known = cache.get(motor)
  if (known) return known
  const profile = tabulate(motor)
  cache.set(motor, profile)
  return profile
}
