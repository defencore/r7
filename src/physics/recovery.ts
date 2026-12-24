import type { Chute, Config, Frame, Input } from '../types.ts'

export function deploy(config: Config, frame: Frame, input: Input) {
  if (config.recovery === 'off' || frame.main || frame.landed) return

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
  } else if (config.recovery === 'dual' && !frame.drogue && ready(config.drogue, input.drogue)) {
    frame.drogue = true
    frame.deployedAt = frame.time
    frame.events.push('Drogue deployed')
  }
}
