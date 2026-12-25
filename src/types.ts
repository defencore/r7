// SI units throughout. Y is up, +X is east and -Z is north.
export type Vec = { x: number; y: number; z: number }
export interface Part {
  id: string
  name: string
  type: string
  mass: number // kg, dry
  offset: number // from nose
  length: number
}
export interface Fins {
  id: string // same id as corresponding Part
  name: string
  freeform: boolean
  count: number
  offset: number // leading root distance from nose
  points: [number, number][] // [aft from leading root, out from body]
  rotation: number // radians
}
export interface Rocket {
  id: string
  name: string
  length: number
  diameter: number
  noseLength: number
  noseShape: string
  dryMass: number
  color: string // hex accent
  parts: Part[]
  fins: Fins[]
  motor?: string // recommended designation
  motorManufacturer?: string
  motorDiameter?: number
  motorLength?: number
  motorMountEnd?: number // aft end of the motor from the nose, including overhang
  embeddedMotor?: Motor
  chuteDiameter?: number
  cd?: number
}
export interface Motor {
  id: string
  name: string
  manufacturer: string
  diameter: number
  length: number
  mass: number // total
  propellant: number
  curve: [number, number][] // time in s, thrust in N
  massSamples?: number[] // kg, at the time of each thrust sample
  cgSamples?: number[] // m from the motor's front, at the same sample times
}
export interface Chute {
  trigger: 'apogee' | 'timer' | 'manual' | 'altitude'
  diameter: number
  time: number
  altitude: number
}
export interface Servo {
  model: 'instant' | 'rate' | 'delay'
  speed: number // max hinge travel in degrees per second
  delayMs: number // command latency, sampled in 10 ms increments
  stallTorque?: number // illustrative limit per actuator, N·m
}
export type FinAxes = Pick<Input, 'pitch' | 'yaw' | 'roll'>
export type FinAxis = keyof FinAxes
export type FinAssignment = FinAxis | 'off' | `-${FinAxis}`
// Even sets share each assignment across opposite fins. Odd sets have
// one entry per fin, in the original order used by the mesh and flight log.
export type FinRouting = { axes: FinAxis[] } | { pairs: FinAssignment[] }
// Body axes with the simulator's control signs: nose down, nose right,
// clockwise from the tail. Values describe the most recent integration step.
export interface RotationState {
  center: number // m aft of the nose
  offset?: { right: number; down: number } // m in the banked body frame
  inertia: FinAxes // diagonal entries about the center of mass, kg·m²
  products?: { pitchYaw: number; pitchRoll: number; yawRoll: number } // signed off-diagonal entries
  torque: FinAxes // mean N·m including damping, also limit reactions through v18
  substeps?: number // v19, internal attitude updates during this recorder interval
  sweptAngle?: number // rad, accumulated rotation along the resolved path
  rate: FinAxes // rad/s at the end of the step
  acceleration: FinAxes // rad/s², mean change in body rates
}
// A manual attitude request is held in world space between button presses.
export interface AngleTarget {
  direction: Vec
  referenceRight: Vec
  bank: number
  stepMinutes: number
}
export interface ServoState {
  target: FinAxes // mixed request before rate and delay
  pending?: readonly FinAxes[] // oldest command first, immutable across recorded samples
}
export interface Config {
  rocket: Rocket
  motor: Motor
  launcher: 'rail' | 'tube' | 'free' | 'air'
  ground: boolean // stop at terrain level, with gravity in either mode
  siteAltitude: number // terrain elevation above sea level, m
  elevation: number // degrees above horizon
  azimuth: number // degrees clockwise from north, default 90
  railLength: number // from tail at launch
  airAltitude: number
  airSpeed: number
  siteEast: number // m, relative to atlas center
  siteNorth: number
  siteLatitude: number // decimal degrees, north positive
  siteLongitude: number // decimal degrees, east positive
  windSpeed: number
  windAzimuth: number // direction of travel
  windSpeedAt1km?: number // m/s, defaults to windSpeed
  windGust?: number // m/s, optional peak variation
  recovery: 'off' | 'single' | 'dual'
  main: Chute
  drogue: Chute
  control: 'off' | 'manual' | 'waypoints'
  finLimit: number // maximum hinge deflection in degrees
  trailingEdge?: boolean // share the steering load with an adjacent fixed panel
  simulateFinLoss?: boolean // enabled by default in new flights
  servo: Servo
  finIds: string[]
  finRouting?: Record<string, FinRouting>
  hingePercent?: Record<string, number>
  finShiftMm?: Record<string, number> // signed travel from the design, positive toward the tail
  waypoints: Vec[]
}
export interface Input {
  legacyAxes?: boolean // recorded before the continuous body frame was introduced
  aim?: AngleTarget
  pitch: number
  yaw: number
  roll: number // positive is clockwise seen from the tail
  power: number // 0.1 to 1, selected by the pilot
  main: boolean
  drogue: boolean
}
// Only affected hinges have an entry. A loss is permanent for that flight.
export interface FinFlow {
  stalled: boolean
  detached: boolean
  efficiency: number
  detachedAt?: number
  extraDragArea?: number
  // Signed root moment and rating in N·m, with uninterrupted exposure above it.
  overload?: { moment: number; limit: number; excessSeconds: number }
}
export type FinFlowMap = Readonly<Record<string, FinFlow>>
export interface FinWake {
  pressureRatio: number // local dynamic pressure fraction due to the upstream wake
  angle: number // signed incidence change in degrees
  normal: number // equivalent change in normal flow before pressure scaling, m/s
}
export type FinWakeMap = Readonly<Record<string, FinWake>>
export interface AirSample {
  pressure: number // static Pa
  temperature: number // K
  density: number // kg/m³
  soundSpeed: number // m/s
  mach: number
  dynamicPressure: number // Pa
  dragFactor: number // ratio to the low-speed drag area
}
export interface Frame {
  time: number
  position: Vec // tail, Y is height above terrain (above pad in pre-v4 recordings)
  centerOfMass?: Vec // v14 world location after mass changes, before any ground impact
  releaseAltitude: number // initial tail height in this recording's coordinates
  onPad: boolean // resting on the launcher before release or after rollback
  velocity: Vec
  direction: Vec // unit vector from tail to nose
  referenceRight: Vec // body right transported with the nose, before applying bank
  acceleration: Vec
  speed: number
  airspeed: number // relative to the surrounding wind, m/s
  air?: AirSample // v10, at this sample's height and airspeed
  g: number // accelerometer magnitude, including support while on the pad
  axialG: number // signed along the thrust axis, positive toward the nose
  lateralG: number // perpendicular magnitude
  // Values used over the last integration interval, before attitude and
  // deployment change. The display and CSV use this same force sample.
  loadDirection: Vec
  loadMass: number
  loadCd?: number // v19 actual airframe Cd for this interval, excluding canopies
  loadDragFactor?: number // airframe multiplier in the preceding interval
  canopyDragArea: number
  canopyLoad?: number // N over the last interval, including the sample of rupture
  mainTorn?: boolean
  drogueTorn?: boolean
  finFlow?: FinFlowMap
  wake?: FinWakeMap // v18, only affected blades in the last interval
  deflections?: Readonly<Record<string, number>> // achieved fractions when individual blades lag
  pressureRatios?: Readonly<Record<string, number>> // local to free-stream dynamic pressure
  hingeMoments?: Readonly<Record<string, number>> // v16, signed aerodynamic N·m per hinge
  finReference?: number // v8: fixed mixing reference at launch, meters from nose
  finPressure: number // estimated normal force per m² at full command
  maxFinLoad: number // largest absolute normal force on one control fin, N
  mass: number
  thrust: number // mean over preceding sample, N
  impulse: number // delivered through this sample, N·s
  phase: string
  apogee: number // max altitude so far
  apogeeTime?: number // v14 time of the highest recorded tail sample
  passedApogee?: boolean // descent from the highest sample so far
  recoveryArmed?: boolean // v14 descent after burnout, independent of the altitude maximum
  deployedAt?: number // opening time of the active canopy, in flight seconds
  onGuide?: boolean
  contactTime?: number // time of touchdown within the last recorder sample
  crossflow?: { force: Vec; bySet: Vec[] } // passive forces in rocket.fins order, N
  dragForce?: Vec // body + canopy drag, in N
  steeringForce?: Vec // total force from the selected fins, in N
  steeringBySet?: ReadonlyMap<string, Vec> // resolved only when area shares no longer apply
  main: boolean
  drogue: boolean
  landed: boolean
  events: string[] // NEW events only for this step
  waypoint: number
  bank: number // accumulated body roll in degrees
  rotation?: RotationState // absent on recordings made before physics v6
  aim?: AngleTarget
  servo?: ServoState
  pitch: number // normalized input applied
  yaw: number
  roll: number // positive is clockwise seen from the tail
  power: number // 0.1 to 1, selected by the pilot
}
export interface Load {
  id: string
  name: string
  g: number
  force: number // N
}
