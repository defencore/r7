import type { Motor } from '../types'

/** Parse one or more RASP records. Header dimensions are millimetres,
 * masses are kilograms and sample units are seconds and newtons. */
export function parseEng(source: string): Motor[] {
  const motors: Motor[] = []
  let motor: Motor | undefined
  function finish() {
    if (!motor) return
    const { curve, name } = motor
    if (curve.length < 2 || !curve.some(([, thrust]) => thrust > 0)) {
      throw new Error(`${name} has no usable thrust curve.`)
    }
    if (curve[0][0] > 0) curve.unshift([0, 0])
    motors.push(motor)
  }

  for (const [index, line] of source.split(/\r\n?|\n/).entries()) {
    const data = line.split(';', 1)[0].trim()
    if (!data) continue
    const fields = data.split(/\s+/)
    const error = (reason: string) => new Error(`Motor file, line ${index + 1} — ${reason}`)
    if (fields.length >= 7) {
      finish()
      const [name, dia, len, , fuel, total, ...brand] = fields
      const diameter = Number(dia) / 1000
      const length = Number(len) / 1000
      const propellant = Number(fuel)
      const mass = Number(total)
      if (!(
        diameter > 0 &&
        diameter <= 1 &&
        length > 0 &&
        length <= 10 &&
        mass > 0 &&
        mass <= 1000 &&
        propellant >= 0 &&
        propellant <= mass
      )) {
        throw error('check dimensions, propellant and total mass.')
      }
      const manufacturer = brand.join(' ')
      const id = `${manufacturer}-${name}`.toLowerCase()
      motor = {
        id: motors.some((m) => m.id === id) ? `${id}-${index}` : id,
        name,
        manufacturer,
        diameter,
        length,
        propellant,
        mass,
        curve: [],
      }
      if (motors.length >= 2000) throw error('too many profiles for one import.')
    } else {
      if (!motor || fields.length !== 2) throw error('expected a RASP header or a time and thrust pair.')
      const [time, thrust] = fields.map(Number)
      const prev = motor.curve.at(-1)
      if (!(time >= 0 && time <= 3600 && thrust >= 0 && thrust <= 1e6)) {
        throw error('invalid thrust or time.')
      }
      if (prev && time <= prev[0]) {
        if (time === prev[0] && thrust === prev[1]) continue
        throw error('sample times must increase.')
      }
      motor.curve.push([time, thrust])
    }
  }
  finish()
  if (!motors.length) throw new Error('No motor profiles found in this file.')
  return motors
}

export async function parseMotors(file: File): Promise<Motor[]> {
  if (file.size > 8 * 1024 * 1024) throw new Error('Motor files must be under 8 MB.')
  return parseEng(await file.text())
}
