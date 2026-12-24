import type { AirSample } from '../types.ts'
import { standardAir } from '../flight/atmosphere.ts'

// The designs supply at most a low-speed Cd. These smooth game curves are
// illustrative, with no singularity at Mach 1. The wave contribution peaks
// just past sonic speed and decays gradually. It applies to the airframe,
// never to the parachute or directly to the atmospheric density.
// Qualitative trend: https://ntrs.nasa.gov/citations/20230002822
function smooth(t: number) {
  const x = Math.max(0, Math.min(1, t))
  return x * x * (3 - 2 * x)
}

export function dragFactor(mach: number) {
  const wave = mach < 1.1 ? smooth((mach - 0.7) / 0.4) : 1 / (1 + ((mach - 1.1) / 0.9) ** 2)
  return 1 + 0.6 * wave
}

// A separate bounded normal-force response for steering, passive restoring
// moments and blade loads. A drag multiplier is not a lift coefficient.
export function normalFactor(mach: number) {
  return 1 + 0.1 * smooth((mach - 0.7) / 0.3) - 0.3 * smooth(mach - 1)
}

export function airSample(altitudeAsl: number, airspeed: number): AirSample {
  const air = standardAir(altitudeAsl)
  const mach = airspeed / air.soundSpeed
  return {
    ...air,
    mach,
    dynamicPressure: 0.5 * air.density * airspeed ** 2,
    dragFactor: dragFactor(mach),
  }
}
