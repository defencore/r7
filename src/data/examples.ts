import type { Fins, Motor, Part, Rocket } from '../types.ts'

export function exampleFilename(rocket: Rocket) {
  return rocket.name.toLowerCase().replaceAll(' ', '-') + '.ork'
}

// Source for the bundled single-stage OpenRocket designs and RASP examples.
// Use "node --experimental-strip-types src/data/export-examples.mjs" to refresh
// the downloadable files after editing these figures. All dimensions are SI.
export const motors: Motor[] = [
  {
    id: 'r7-e15',
    name: 'E15',
    manufacturer: 'R7',
    diameter: 0.024,
    length: 0.095,
    mass: 0.056,
    propellant: 0.026,
    curve: [
      [0, 0],
      [0.03, 14],
      [0.08, 32],
      [0.16, 26],
      [0.25, 16],
      [0.5, 14.5],
      [1.2, 14],
      [1.91, 13.5],
      [2, 0],
    ],
  },
  {
    id: 'r7-c6',
    name: 'C6',
    manufacturer: 'R7',
    diameter: 0.018,
    length: 0.07,
    mass: 0.024,
    propellant: 0.012,
    curve: [
      [0, 0],
      [0.04, 10],
      [0.09, 14],
      [0.22, 6.1],
      [0.56, 5.4],
      [1.34, 5.1],
      [1.56, 5],
      [1.65, 0],
    ],
  },
  {
    id: 'r7-f24',
    name: 'F24',
    manufacturer: 'R7',
    diameter: 0.029,
    length: 0.119,
    mass: 0.11,
    propellant: 0.053,
    curve: [
      [0, 0],
      [0.05, 32],
      [0.12, 52],
      [0.31, 30],
      [0.73, 24],
      [1.25, 23],
      [2.45, 20],
      [2.6, 0],
    ],
  },
]

type FinSpec = [offset: number, count: number, mass: number, points: Fins['points']]

function model(
  index: number,
  name: string,
  color: string,
  noseShape: string,
  length: number,
  diameter: number,
  noseLength: number,
  chuteDiameter: number,
  masses: [number, number, number, number, number],
  tail: FinSpec,
  trim?: FinSpec,
): Rocket {
  const uid = (n: number) => `bfad750${index}-5e65-4718-8ac3-20fee300000${n}`
  const motor = motors[index]
  const [nose, tube, chute, packageMass, mount] = masses
  const parts: Part[] = [
    { id: uid(1), name: 'Nose cone', type: 'nosecone', mass: nose, length: noseLength, offset: 0 },
    {
      id: uid(2),
      name: 'Body tube',
      type: 'bodytube',
      mass: tube,
      length: length - noseLength,
      offset: noseLength,
    },
    {
      id: uid(3),
      name: 'Main parachute',
      type: 'parachute',
      mass: chute,
      length: length * 0.1,
      offset: length * 0.26,
    },
    {
      id: uid(4),
      name: 'Avionics',
      type: 'masscomponent',
      mass: packageMass,
      length: length * 0.1,
      offset: length * 0.43,
    },
    {
      id: uid(5),
      name: 'Motor mount',
      type: 'innertube',
      mass: mount,
      length: motor.length,
      offset: length - motor.length,
    },
  ]
  const fins: Fins[] = []
  function addSet(label: string, [offset, count, mass, points]: FinSpec) {
    const id = uid(parts.length + 1)
    parts.push({ id, name: label, type: 'freeformfinset', offset, length: points.at(-1)![0], mass })
    fins.push({ id, name: label, freeform: true, count, offset, points, rotation: 0 })
  }
  addSet('Tail fins', tail)
  if (trim) addSet('Trim fins', trim)
  return {
    id: uid(0),
    name,
    length,
    diameter,
    noseLength,
    noseShape,
    color,
    parts,
    fins,
    dryMass: parts.reduce((sum, part) => sum + part.mass, 0),
    motor: motor.name,
    chuteDiameter,
  }
}

export const rockets: Rocket[] = [
  model(
    0,
    'Astra X1',
    '#f4531a',
    'ogive',
    0.85,
    0.055,
    0.18,
    0.62,
    [0.031, 0.072, 0.021, 0.018, 0.012],
    [
      0.665,
      4,
      0.027,
      [
        [0, 0],
        [0.099, 0.09],
        [0.171, 0.09],
        [0.171, 0],
      ],
    ],
    [
      0.291,
      4,
      0.004,
      [
        [0, 0],
        [0.032, 0.024],
        [0.054, 0.024],
        [0.054, 0],
      ],
    ],
  ),
  model(
    1,
    'Kestrel',
    '#1670c4',
    'conical',
    0.51,
    0.03,
    0.102,
    0.36,
    [0.011, 0.019, 0.007, 0.006, 0.005],
    [
      0.39,
      3,
      0.009,
      [
        [0, 0],
        [0.072, 0.054],
        [0.117, 0.054],
        [0.098, 0],
      ],
    ],
  ),
  model(
    2,
    'Nimbus XL',
    '#008d82',
    'ellipsoid',
    1.18,
    0.076,
    0.192,
    0.85,
    [0.063, 0.131, 0.039, 0.051, 0.028],
    [
      0.931,
      4,
      0.06,
      [
        [0, 0],
        [0.129, 0.114],
        [0.19, 0.115],
        [0.222, 0.085],
        [0.219, 0],
      ],
    ],
    [
      0.573,
      4,
      0.012,
      [
        [0, 0],
        [0.077, 0.044],
        [0.11, 0.044],
        [0.121, 0],
      ],
    ],
  ),
]
