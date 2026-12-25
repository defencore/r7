import type { Frame } from '../types.ts'

export type FlightEvent = { time: number; label: string }

// The time field always selects a recorder sample. A touchdown sample has
// its own physical contactTime, which may fall before the end of that tick.
export function recordEvents(
  events: FlightEvent[],
  previous: Frame | undefined,
  frame: Frame,
  version: number,
) {
  // Replace a provisional maximum if a later climb exceeds it.
  if (version >= 14 && previous?.passedApogee && !frame.passedApogee) {
    const peak = events.findIndex((event) => event.label === 'Apogee')
    if (peak >= 0) events.splice(peak, 1)
  }
  for (const label of frame.events) {
    let time = frame.time
    if (version >= 15 && (label === 'Ignition' || label === 'Air release')) time = 0
    if (version >= 14 && label === 'Apogee') time = frame.apogeeTime ?? time
    const event = { time, label }
    if (!events.length || events[events.length - 1].time <= time) events.push(event)
    else {
      let index = events.length
      while (index && events[index - 1].time > time) index--
      events.splice(index, 0, event)
    }
  }
}

// CSV can be exported from a frame array alone. Use the recorder's exact
// event ordering without editing old frames or re-simulating the flight.
export function eventsBySample(frames: Frame[], version: number) {
  const events: FlightEvent[] = []
  for (let i = 0; i < frames.length; i++) recordEvents(events, frames[i - 1], frames[i], version)
  const rows = new Map<number, string[]>()
  for (const { time, label } of events) {
    const row = rows.get(time)
    if (row) row.push(label)
    else rows.set(time, [label])
  }
  return rows
}
