import assert from 'node:assert/strict'
import { test } from 'node:test'
import { motors, rockets } from '../data/examples.ts'
import { motorMatches, preset } from './models.ts'

const profile = { ...motors[0], name: 'E15', manufacturer: 'Test Motors' }
const design = {
  ...rockets[0],
  motor: ' e 15 - 5 ',
  motorManufacturer: 'testmotors',
  motorDiameter: profile.diameter,
  motorLength: profile.length,
}

test('prefer the exact designation before falling back to a profile without a delay', () => {
  const exact = { ...profile, name: 'E15-5' }
  assert.equal(preset(design, [profile, exact]).motor, exact)
  const differentDelay = { ...profile, name: 'E15-3' }
  assert.equal(preset(design, [differentDelay, profile]).motor, profile)
  assert.ok(!motorMatches(design, differentDelay))
  assert.ok(motorMatches({ ...design, motor: 'E15' }, exact))
  for (const motor of [' e 15 - 5 ', 'E15-P', 'E15-4.5', 'E15']) {
    const rocket = { ...design, motor }
    assert.equal(preset(rocket, [motors[1], profile]).motor, profile)
    assert.ok(motorMatches(rocket, profile))
  }
  assert.ok(!motorMatches({ ...design, motor: 'E15-X' }, profile))
  assert.ok(!motorMatches({ ...design, motor: 'E150' }, profile))
})

test('same-name motors are distinguished by imported dimensions and manufacturer', () => {
  const wrongDiameter = { ...profile, diameter: 0.018 }
  const wrongLength = { ...profile, length: 0.11 }
  const wrongBrand = { ...profile, manufacturer: 'Other' }
  const mismatches = [wrongDiameter, wrongLength, wrongBrand]
  for (const m of mismatches) assert.ok(!motorMatches(design, m))
  const rounded = { ...profile, length: profile.length + 0.0003 }
  assert.ok(motorMatches(design, rounded))
  assert.equal(preset(design, [...mismatches, rounded]).motor, rounded)
  assert.equal(preset(design, mismatches).motor, wrongBrand)
})

test('fallbacks remain distinguishable from a matched motor and ties preserve catalog order', () => {
  const unknown = { ...design, motor: 'X999' }
  const fallback = preset(unknown, [motors[1], profile]).motor
  assert.equal(fallback, profile)
  assert.ok(!motorMatches(unknown, fallback))
  assert.ok(!motorMatches({ ...rockets[0], motor: undefined }, profile))
  assert.ok(motorMatches(rockets[0], profile))
  assert.equal(preset(rockets[0], [profile, motors[0]]).motor, profile)
})
