import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync, zipSync, strToU8, Zip, ZipDeflate } from 'fflate'
import { readDesign, readEmbeddedCurve } from './archive.ts'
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

test('reads only the referenced embedded profile at the root or inside a folder', () => {
  const profile = '<engine name="Synthetic"/>'
  const other = strToU8('unrelated')
  for (const prefix of ['', 'folder/model/']) {
    const bytes = zipSync({
      [prefix + 'rocket.ork']: strToU8('<rocket/>'),
      [prefix + 'curves/abc123.rse']: other,
      [prefix + 'thrustcurves/abc1234.rse']: other,
      [prefix + 'thrustcurves/abc123.rse.bak']: other,
      [prefix + 'thrustcurves/abc123.rse']: strToU8(profile),
    })
    assert.equal(readEmbeddedCurve(bytes, 'ABC123'), profile)
    assert.equal(readEmbeddedCurve(bytes, 'absent'), undefined)
    assert.equal(readDesign(bytes), '<rocket/>')
  }
})

test('embedded profiles require a ZIP and a plain filename identifier', () => {
  const data = strToU8('<rocket/>')
  assert.equal(readEmbeddedCurve(data, 'abc'), undefined)
  assert.equal(readEmbeddedCurve(gzipSync(data), 'abc'), undefined)
  const bytes = zipSync({
    'thrustcurves/../other.rse': data,
    'thrustcurves/nested/abc.rse': data,
    'thrustcurves/.rse': data,
    '../thrustcurves/abc.rse': data,
  })
  for (const id of ['../other', 'nested/abc', '', 'abc'])
    assert.equal(readEmbeddedCurve(bytes, id), undefined)
})

test('limits both the archive and streamed profile bytes, skipping unreferenced data', () => {
  const oversized = new Uint8Array(32 * 1024 * 1024 + 1)
  oversized.set([0x50, 0x4b])
  assert.throws(() => readEmbeddedCurve(oversized, 'abc'), /32 MB/)

  // Streaming ZIP entries have no original size available at the local header.
  const chunks: Uint8Array[] = []
  const zip = new Zip((error, chunk) => {
    if (error) throw error
    chunks.push(chunk)
  })
  const entry = new ZipDeflate('thrustcurves/abc.rse', { level: 1 })
  zip.add(entry)
  entry.push(new Uint8Array(8 * 1024 * 1024 + 1), true)
  zip.end()
  const bytes = Buffer.concat(chunks)
  assert.equal(readEmbeddedCurve(bytes, 'absent'), undefined)
  assert.throws(() => readEmbeddedCurve(bytes, 'abc'), /8 MB/)
})

test('the bundled RASP file has three valid profiles', () => {
  const profiles = parseEng(readFileSync('public/examples/motors.eng', 'utf8'))
  assert.equal(profiles.length, 3)
  assert.equal(profiles[0].diameter, 0.024)
  assert.throws(() => parseEng('C6 18 70 0 .012 .024 R7\n.2 10\n.1 5'))
})
