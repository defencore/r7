import type { Config, FinAxes, Frame } from '../types.ts'
import { airframe } from '../physics/airframe.ts'
import { routedFraction } from '../physics/routing.ts'

const unitCommands = {
  pitch: { pitch: 1, yaw: 0, roll: 0 },
  yaw: { pitch: 0, yaw: 1, roll: 0 },
  roll: { pitch: 0, yaw: 0, roll: 1 },
}

// Applied describes hinges still attached at the end of the sample. A blade
// that just came off keeps its last interval's force in the separate load log.
// Test each axis independently of the current command, stall and airspeed.
export function axisReadings(
  config: Config,
  frame: FinAxes & Pick<Frame, 'finFlow' | 'servo' | 'deflections' | 'finReference'>,
  target = frame.servo?.target ?? frame,
) {
  const { hinges, selected } = airframe(config)
  const attached = hinges.filter(({ fin, key }) => selected(fin) && !frame.finFlow?.[key]?.detached)
  const nominal = { pitch: frame.pitch, yaw: frame.yaw, roll: frame.roll }
  return (['pitch', 'yaw', 'roll'] as const).map((axis) => {
    // Individual servos can lag the mixed reference by different amounts.
    // Project just that tracking error onto each supported axis. This keeps
    // the original command reading for a sparse set with no actuator lag.
    let error = 0,
      weight = 0
    for (const hinge of attached) {
      const projection = routedFraction(config, hinge, unitCommands[axis], frame.finReference)
      if (!projection) continue
      weight += projection ** 2
      const actual = frame.deflections?.[hinge.key]
      if (actual !== undefined) {
        error += projection * (actual - routedFraction(config, hinge, nominal, frame.finReference))
      }
    }
    const supported = weight > 0
    return {
      axis,
      requested: target[axis],
      applied: supported ? Math.min(1, Math.max(-1, frame[axis] + error / weight)) : undefined,
      reason: supported ? undefined : `No attached fin in the selected sets responds to ${axis}.`,
    }
  })
}
