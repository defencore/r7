import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync, zipSync, strToU8 } from 'fflate'
import { readDesign } from './archive.ts'
import { parseEng } from './eng.ts'
import { readFileSync } from 'node:fs'

test('reads plain, zipped and gzipped model data', () => {
  const model = '<openrocket><rocket><name>Test</name></rocket></openrocket>'
  const bytes = strToU8(model)
  for (const input of [
    bytes,
    gzipSync(bytes),
    zipSync({ 'rocket.ork': bytes, 'readme.txt': strToU8('unexpected') }),
  ]) {
    assert.equal(readDesign(input), model)
  }
  assert.throws(() => readDesign(zipSync({ 'readme.txt': bytes })))
})
test('the bundled RASP file has three valid profiles', () => {
  const profiles = parseEng(readFileSync('public/examples/motors.eng', 'utf8'))
  assert.equal(profiles.length, 3)
  assert.equal(profiles[0].diameter, 0.024)
  assert.throws(() => parseEng('C6 18 70 0 .012 .024 R7\n.2 10\n.1 5'))
})
