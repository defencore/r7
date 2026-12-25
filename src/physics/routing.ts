import type { Config, FinAssignment, FinAxis, FinRouting, Fins } from '../types.ts'
import { finFraction, finSide, mix, type Command, type Deflection } from './fins.ts'

type Routing = Pick<Config, 'finRouting'>
type Blade = { fin: Fins; index: number; angle: number; offset: number; key: string }
const all: FinAxis[] = ['pitch', 'yaw', 'roll']
const automatic = { axes: all }

export function routingFor(config: Routing, fin: Fins): FinRouting {
  const routes = config.finRouting
  return routes && Object.hasOwn(routes, fin.id) ? routes[fin.id] : automatic
}

function groupCount(fin: Fins) {
  return fin.count % 2 ? fin.count : fin.count / 2
}

export function pairedRouting(fin: Fins): { pairs: FinAssignment[] } {
  // A mount at 0° points down and moves sideways. Resolve exact diagonals
  // consistently so a 45° rotation still gives two distinct pairs.
  const pairs = Array.from({ length: groupCount(fin) }, (_, i): FinAssignment => {
    const angle = fin.rotation + (2 * Math.PI * i) / fin.count
    const quadrant = Math.floor((2 * angle) / Math.PI + 0.5 + 1e-12)
    return quadrant % 2 ? 'pitch' : 'yaw'
  })
  return { pairs }
}

export function splitControls(first: Fins, second: Fins): Pick<Config, 'finIds' | 'finRouting'> {
  return {
    finIds: [first.id, second.id],
    finRouting: {
      [first.id]:
        first.count >= 4 && first.count % 2 === 0 ? pairedRouting(first) : { axes: ['pitch', 'yaw'] },
      [second.id]: { axes: ['roll'] },
    },
  }
}

function assignment(route: { pairs: FinAssignment[] }, blade: Blade) {
  const group = (blade.index - 1) % groupCount(blade.fin)
  return route.pairs[group] ?? 'off'
}

function axisOf(value: FinAssignment) {
  return (value.startsWith('-') ? value.slice(1) : value) as FinAxis | 'off'
}

// The same assignment drives the servo, simulated force and rendered hinge.
// The original numbering stays fixed even when a member of a pair detaches.
export function routedFraction(config: Routing, blade: Blade, command: Deflection, reference?: number) {
  const measured = command.deflections?.[blade.key]
  if (measured !== undefined) return measured
  const side = finSide(blade.offset, reference)
  const route = routingFor(config, blade.fin)
  if ('axes' in route) {
    const { axes } = route
    if (axes.length === 3) return finFraction(blade.angle, command, side)
    return finFraction(
      blade.angle,
      {
        pitch: axes.includes('pitch') ? command.pitch : 0,
        yaw: axes.includes('yaw') ? command.yaw : 0,
        roll: axes.includes('roll') ? command.roll : 0,
      },
      side,
    )
  }
  const value = assignment(route, blade)
  const axis = axisOf(value)
  if (axis === 'off' || Math.abs(command[axis]) < 1e-12) return 0
  let sign = value.startsWith('-') ? -1 : 1
  if (axis !== 'roll') {
    // Opposite hinges have opposite local axes. For a manual reassignment
    // perpendicular to the original motion, let the first fin lead.
    const opposite = blade.index > groupCount(blade.fin)
    const angle = blade.angle - (opposite ? Math.PI : 0)
    const projection = axis === 'pitch' ? Math.sin(angle) : Math.cos(angle)
    sign *= side * (projection < -1e-12 ? -1 : 1) * (opposite ? -1 : 1)
  }
  return sign * Math.max(-1, Math.min(1, command[axis]))
}

// Only axes sharing an automatic mixer need common travel and speed limits.
// With three axes, two distinct overlapping pairs connect the entire group.
const independent: FinAxis[][] = [['pitch'], ['yaw'], ['roll']]
export function controlGroups(config: Config): FinAxis[][] | undefined {
  if (!config.finRouting) return
  let shared: FinAxis[] | undefined
  for (const fin of config.rocket.fins) {
    if (!fin.freeform || !config.finIds.includes(fin.id)) continue
    const route = routingFor(config, fin)
    if (!('axes' in route) || route.axes.length < 2) continue
    if (route.axes.length === 3 || shared?.some((axis) => !route.axes.includes(axis))) return
    shared = route.axes
  }
  if (!shared) return independent
  return [shared, all.filter((axis) => !shared.includes(axis))]
}

export function driveAxis(config: Routing, blade: Blade) {
  const route = routingFor(config, blade.fin)
  return 'axes' in route ? route.axes[0] : axisOf(assignment(route, blade))
}

export function mixControls(config: Config, input: Command): Command {
  const groups = controlGroups(config)
  if (!groups) return mix(input)
  const { power } = input
  const result = { pitch: 0, yaw: 0, roll: 0, power }
  for (const group of groups) {
    if (group.length === 1) {
      const axis = group[0]
      result[axis] = power * Math.max(-1, Math.min(1, input[axis]))
    } else {
      const mixed = mix({
        pitch: group.includes('pitch') ? input.pitch : 0,
        yaw: group.includes('yaw') ? input.yaw : 0,
        roll: group.includes('roll') ? input.roll : 0,
        power,
      })
      for (const axis of group) result[axis] = mixed[axis]
    }
  }
  return result
}
