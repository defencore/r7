import type { Chute, Config, Frame, Input } from '../types.ts'

// No seam or suspension-line ratings are supplied by the model files. Give
// each canopy an illustrative breaking load per metre of nominal diameter,
// representing a reinforced drogue and an ordinary main.
const strengthPerMeter = { main: 140, drogue: 280 }

export function checkCanopy(config: Config, previous: Frame, frame: Frame) {
  if (!previous.main && !previous.drogue) return
  const stage = previous.main ? 'main' : 'drogue'
  const strength = config[stage].diameter * strengthPerMeter[stage]
  if ((frame.canopyLoad ?? 0) <= strength) return
  // The interval ending here carried the opening load. Release the canopy
  // at this boundary so the recorded load stays intact and the next step
  // has no tension, drag or suspension moment from the torn canopy.
  frame[stage] = false
  if (stage === 'main') frame.mainTorn = true
  else frame.drogueTorn = true
  delete frame.deployedAt
  frame.events.push(stage === 'main' ? 'Main parachute torn' : 'Drogue parachute torn')
}

// Main deployment retires the drogue permanently, even if the main then
// tears. A failed drogue still leaves the main available.
export function canDeploy(config: Config, frame: Frame, stage: 'main' | 'drogue') {
  if (config.recovery === 'off' || frame.main || frame.mainTorn || frame.landed) return false
  return stage === 'main' || (config.recovery === 'dual' && !frame.drogue && !frame.drogueTorn)
}

export function deploy(config: Config, frame: Frame, input: Input) {
  if (!canDeploy(config, frame, 'main')) return

  function ready(chute: Chute, command: boolean) {
    if (command) return true
    switch (chute.trigger) {
      case 'timer':
        return frame.time >= chute.time
      case 'manual':
        return false
      case 'apogee':
        return frame.passedApogee
      case 'altitude':
        return frame.passedApogee && frame.velocity.y <= 0 && frame.position.y <= chute.altitude
    }
  }

  if (ready(config.main, input.main)) {
    frame.main = true
    frame.drogue = false
    frame.deployedAt = frame.time
    frame.events.push('Main deployed')
  } else if (canDeploy(config, frame, 'drogue') && ready(config.drogue, input.drogue)) {
    frame.drogue = true
    frame.deployedAt = frame.time
    frame.events.push('Drogue deployed')
  }
}
