import { test } from 'node:test'
import assert from 'node:assert/strict'
import { motors, rockets } from '../data/examples.ts'
import { defaultSite } from '../flight/site.ts'
import type { Config, Frame, Input } from '../types.ts'
import { DT, initialFrame, loads, step } from './index.ts'
import { G } from './airframe.ts'
import { motorProfile } from './motor.ts'
import { norm } from './vector.ts'

const example: Config = {
  rocket: rockets[0],
  motor: motors[0],
  launcher: 'rail',
  ground: true,
  siteAltitude: 0,
  railLength: 1,
  elevation: 82,
  azimuth: 90,
  airSpeed: 25,
  airAltitude: 50,
  ...defaultSite,
  windSpeed: 2,
  windAzimuth: 90,
  recovery: 'single',
  main: { trigger: 'apogee', diameter: 0.62, time: 5, altitude: 65 },
  drogue: { trigger: 'apogee', diameter: 0.25, time: 3, altitude: 120 },
  control: 'off',
  finLimit: 20,
  servo: { model: 'instant', speed: 180, delayMs: 50 },
  finIds: rockets[0].fins.map((fin) => fin.id),
  waypoints: [],
}
const idle: Input = { pitch: 0, yaw: 0, roll: 0, power: 1, main: false, drogue: false }
function run(config: Config, until: number, input = idle, start = initialFrame(config)) {
  let frame = start
  const events: string[] = []
  while (!frame.landed && frame.time < until) {
    frame = step(config, frame, input)
    events.push(...frame.events)
  }
  return { frame, events }
}

test('a complete flight burns all propellant and logs each event once', () => {
  const { frame, events } = run(example, 200)
  const panels = ['Trim fins · 2', 'Trim fins · 4', 'Tail fins · 2', 'Tail fins · 4']
  assert.deepEqual(events, [
    'Ignition',
    'Liftoff',
    'Rail exit',
    'Burnout',
    ...panels.map((name) => name + ' stalled'),
    'Apogee',
    'Main deployed',
    ...panels.map((name) => name + ' flow restored'),
    'Touchdown',
  ])
  assert.equal(frame.landed, true)
  assert.equal(frame.position.y, 0)
  assert.ok(frame.apogee > 200 && frame.apogee < 320)
  assert.ok(frame.speed < 5)
  assert.ok(
    Math.abs(frame.mass - (example.rocket.dryMass + example.motor.mass - example.motor.propellant)) <
      1e-10,
  )
  assert.deepEqual(step(example, frame, idle).events, [])
})

test('linear interpolation preserves sub-step thrust impulse', () => {
  const profile = motorProfile({
    ...example.motor,
    curve: [
      [0, 0],
      [0.002, 100],
      [0.004, 0],
    ],
  })
  assert.equal(profile.impulse(0.001), 0.025)
  assert.equal(profile.impulse(0.01), 0.2)
  assert.equal(profile.massAt(0.2), example.motor.mass - example.motor.propellant)
})

test('an unpowered drag-free release follows the analytic parabola', () => {
  const config: Config = {
    ...example,
    rocket: { ...example.rocket, cd: 0 },
    motor: {
      ...example.motor,
      curve: [
        [0, 0],
        [1, 0],
      ],
    },
    windSpeed: 0,
    launcher: 'air',
    airSpeed: 20,
    elevation: 30,
    recovery: 'off',
  }
  const { frame } = run(config, 2)
  assert.ok(Math.abs(frame.position.y - (50 + 20 - 0.5 * G * 4)) < 1e-9)
  assert.ok(Math.abs(frame.position.x - Math.sqrt(3) * 20) < 1e-9)
  assert.ok(frame.g < 1e-8)
})

test('low thrust never produces a negative altitude or an endless launch', () => {
  const config: Config = {
    ...example,
    motor: {
      ...example.motor,
      curve: [
        [0, 1],
        [2, 0],
      ],
    },
  }
  const { frame, events } = run(config, 10)
  assert.deepEqual(events, ['Ignition', 'Burnout', 'No liftoff'])
  assert.equal(frame.landed, true)
  assert.equal(frame.g, 1)
  assert.equal(frame.position.y, initialFrame(config).position.y)
})

test('a tube shields from wind, while free launch has no guide event', () => {
  const tube: Config = { ...example, launcher: 'tube', railLength: 2 }
  const { frame } = run(tube, 0.15)
  assert.equal(frame.onGuide, true)
  assert.deepEqual(frame, run({ ...tube, windSpeed: 50 }, 0.15).frame)
  assert.ok(run(tube, 1).events.includes('Tube exit'))
  const panels = ['Tail fins · 2', 'Tail fins · 4', 'Trim fins · 2', 'Trim fins · 4']
  assert.deepEqual(run({ ...example, launcher: 'free' }, 1).events, [
    'Ignition',
    'Liftoff',
    ...panels.map((name) => name + ' stalled'),
    ...panels.map((name) => name + ' flow restored'),
  ])
})

test('dual recovery delays main until descending through the selected altitude', () => {
  const dual: Config = { ...example, recovery: 'dual', main: { ...example.main, trigger: 'altitude' } }
  const { frame: high } = run(dual, 10)
  assert.ok(high.drogue && !high.main)
  let f = high
  while (!f.main && f.time < 90) f = step(dual, f, idle)
  assert.ok(f.main && !f.drogue && f.velocity.y < 0 && f.position.y <= dual.main.altitude)
  assert.deepEqual(f.events, ['Main deployed'])
})

test('timer, manual and oversized canopies remain stable', () => {
  const timed: Config = { ...example, main: { ...example.main, trigger: 'timer', diameter: 12 } }
  const { frame } = run(timed, 5)
  assert.ok(frame.main && frame.time === frame.deployedAt)
  assert.ok(Number.isFinite(run(timed, 8).frame.speed))
  const manual: Config = { ...example, main: { ...example.main, trigger: 'manual' } }
  const { frame: before } = run(manual, 9)
  assert.ok(!before.main && before.passedApogee)
  assert.ok(step(manual, before, { ...idle, main: true }).main)
})

test('selected freeform fin area affects pitch, yaw and attachment loads', () => {
  const config: Config = { ...example, control: 'manual', windSpeed: 0, elevation: 90 }
  const turn = { ...idle, pitch: 1, yaw: 1 }
  const { frame: all } = run(config, 1, turn)
  const { frame: trim } = run({ ...config, finIds: config.finIds.slice(1) }, 1, turn)
  const { frame: none } = run({ ...config, finIds: [] }, 1, turn)
  assert.ok(all.position.x > trim.position.x && trim.position.x > none.position.x)
  assert.ok(all.position.z > trim.position.z && trim.position.z > none.position.z)
  assert.ok(Math.abs(norm(all.direction) - 1) < 1e-10)
  const parts = loads(config, all)
  assert.equal(parts.length, config.rocket.parts.length + 1)
  assert.ok(parts.every((load) => Number.isFinite(load.g) && Number.isFinite(load.force)))
  assert.ok(parts.some((load) => Math.abs(load.g - all.g) > 1e-6))
  const tail = parts.find((load) => load.id === config.finIds[0])!
  assert.ok(tail.force > 0)
})

test('waypoint progress and replay remain deterministic after restoring a frame', () => {
  const config: Config = {
    ...example,
    control: 'waypoints',
    waypoints: [
      { x: 3, y: 14, z: 0 },
      { x: 12, y: 70, z: 8 },
    ],
  }
  const { frame, events } = run(config, 3)
  assert.equal(frame.waypoint, 2)
  assert.equal(events.filter((event) => event.startsWith('Waypoint')).length, 2)
  const saved: Frame = structuredClone(run(config, 1).frame)
  const resumed = run(config, 3, idle, saved)
  assert.equal(saved.time, 1)
  assert.equal(step(config, saved, idle).time, 1 + DT)
  assert.deepEqual(resumed.frame, frame)
})

test('CSV retains every sample and component and escapes untrusted spreadsheet fields', async () => {
  const { flightCsv } = await import('./csv.ts')
  const config = {
    ...example,
    rocket: { ...example.rocket, name: '\t =1+1' },
    motor: { ...example.motor, name: 'Example "A", test' },
  }
  const initial = initialFrame(config)
  const frames = [initial, step(config, initial, idle)]
  const csv = flightCsv(config, frames)
  const [header, first, second, end] = (await csv.text()).split('\r\n')
  assert.equal(csv.type, 'text/csv;charset=utf-8')
  assert.equal(end, '')
  assert.ok(header.includes('"ax_m_s2"') && header.includes('"az_m_s2"'))
  assert.ok(header.includes('Tail fins [g]') && header.includes('Trim fins [N]'))
  assert.ok(header.includes('motor [N]'))
  assert.ok(first.startsWith(`0.00,"'=1+1","Example ""A"", test"`))
  assert.ok(first.includes('"Ready","Ignition"'))
  assert.ok(second.startsWith('0.01,') && second.includes('"Ignition",""'))
})

test('proportional keyboard commands and mixed fins stay inside the hinge limit', async () => {
  const { mix, finAngle } = await import('./fins.ts')
  const { keyPower, updateKeys } = await import('../flight/keyboard.ts')
  const { Recorder } = await import('../flight/recorder.ts')
  const rec = new Recorder({ ...example, control: 'manual' })
  for (let i = 1; i <= 10; i++) {
    const power = keyPower('Digit' + (i % 10))
    assert.equal(power, i / 10)
    rec.input.power = power!
    for (const [key, axis, sign] of [
      ['KeyA', 'yaw', -1],
      ['KeyD', 'yaw', 1],
      ['KeyW', 'pitch', -1],
      ['KeyS', 'pitch', 1],
      ['KeyQ', 'roll', -1],
      ['KeyE', 'roll', 1],
    ] as const) {
      updateKeys(rec, new Set([key]))
      assert.equal(rec.controls[axis], (sign * i) / 10)
      const angle = axis === 'pitch' ? Math.PI / 2 : 0
      assert.equal(finAngle(angle, rec.controls, 20), sign * i * 2)
    }
    const combo = mix({ pitch: 1, yaw: 1, roll: 1, power: power! })
    for (let a = 0; a < 360; a++)
      assert.ok(Math.abs(finAngle((a * Math.PI) / 180, combo, 20)) <= i * 2 + 1e-9)
  }
})

test('opposite roll commands are symmetric and half power halves the turn below the rate limit', () => {
  const cfg: Config = { ...example, control: 'manual', windSpeed: 0, elevation: 90 }
  const turn = (roll: number) => run(cfg, 1, { ...idle, roll }).frame
  const full = turn(1)
  assert.ok(full.bank > 0)
  assert.ok(Math.abs(turn(-1).bank + full.bank) < 1e-10)
  assert.equal(full.rotation!.rate.roll, 10 * Math.PI)
  // The wake between rows depends on deflection. Check linear response
  // below the rate limit on the single-row example.
  const single = { ...cfg, rocket: rockets[1], motor: motors[1], finIds: [rockets[1].fins[0].id] }
  const early = run(single, 0.2, { ...idle, roll: 1 }).frame
  assert.ok(early.rotation!.rate.roll > 0 && early.rotation!.rate.roll < 10 * Math.PI)
  const half = run(single, 0.2, { ...idle, roll: 1, power: 0.5 }).frame
  assert.ok(Math.abs(half.bank - early.bank / 2) < 1e-10)
  const pitch = { ...idle, pitch: 1 }
  const halfPower = run(cfg, 1, { ...pitch, power: 0.5 }).frame
  assert.equal(halfPower.position.x, run({ ...cfg, finLimit: 10 }, 1, pitch).frame.position.x)
  assert.ok(halfPower.position.x < run(cfg, 1, pitch).frame.position.x)
  assert.equal(run({ ...cfg, finIds: [] }, 1, { ...idle, roll: 1 }).frame.bank, 0)
})

test('recording preserves keyboard commands and replays identical frames at different speeds', async () => {
  const { Recorder } = await import('../flight/recorder.ts')
  const rec = new Recorder({ ...example, control: 'manual' })
  rec.input.power = 0.5
  rec.toggle()
  rec.input.roll = 1
  rec.tick(1)
  const saved = rec.frame
  assert.ok(saved.bank > 0)
  rec.seek(0.5)
  rec.rate = 0.1
  rec.toggle()
  rec.tick(5)
  assert.equal(rec.frame, saved)
  assert.equal(rec.frame.power, 0.5)
  assert.equal(rec.frame.roll, 0.5)
  rec.reset()
  assert.equal(rec.saved.length, 1)
  assert.equal(rec.frame.time, 0)
  rec.rate = 0.01
  rec.toggle()
  rec.tick(1)
  assert.equal(rec.frame.time, 0.01)
})

test('reload restores the last landing, pilot setup, exact samples and replay cursor', async () => {
  const { Recorder } = await import('../flight/recorder.ts')
  const { sessionData, resume } = await import('../flight/cache.ts')
  const { defaultView } = await import('../scene/camera.ts')
  const rec = new Recorder({
    ...example,
    finLimit: 17,
    control: 'manual',
    siteEast: 110,
    siteNorth: -65,
    windSpeed: 3.2,
  })
  rec.toggle()
  rec.input.power = 0.5
  rec.input.roll = 1
  rec.tick(0.65)
  rec.input.roll = 0
  rec.input.pitch = 1
  rec.tick(0.4)
  rec.release()
  rec.tick(4)
  rec.input.main = true
  rec.rate = 10
  rec.tick(60)
  assert.equal(rec.playing, false)
  assert.equal(rec.frame.phase, 'Landed')
  const landedIndex = rec.index
  rec.tick(1)
  assert.equal(rec.index, landedIndex)
  const view = { ...defaultView, orbit: 1.35, showMap: true }
  const reload = () => resume(JSON.parse(JSON.stringify(sessionData(rec, view))), { rockets, motors })!
  const saved = reload()
  assert.equal(saved.rec.index, landedIndex)
  assert.equal(saved.rec.playing, false)
  assert.equal(saved.rec.rate, 10)
  assert.equal(saved.rec.input.power, 0.5)
  assert.deepEqual(saved.view, view)
  assert.deepEqual(saved.rec.run, rec.run)
  rec.seek(1)
  assert.equal(reload().rec.index, 100)
  rec.reset()
  const fresh = reload()
  assert.equal(fresh.rec.started, false)
  assert.equal(fresh.rec.saved[0].frames.length, landedIndex + 1)
  assert.equal(fresh.rec.run.config.siteEast, 110)
})
