import { Gunzip, Unzip, UnzipInflate } from 'fflate'

// Only inflate the requested entry. Other designs, motor curves and images
// may share the archive and do not count against its decoded entry limit.
const MAX_SIZE = 32 * 1024 * 1024
const MAX_CURVE_SIZE = 8 * 1024 * 1024
const CHUNK = 4096
const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b

function checkSize(size: number, limit = MAX_SIZE) {
  if (size <= limit) return
  if (limit === MAX_CURVE_SIZE)
    throw new Error('Embedded motor profiles must be under 8 MB after decompression.')
  throw new Error('OpenRocket files must be under 32 MB before and after decompression.')
}

function readText(bytes: Uint8Array, matches: (name: string) => boolean, limit: number) {
  checkSize(bytes.length)
  const zip = isZip(bytes)
  const gzip = bytes[0] === 0x1f && bytes[1] === 0x8b
  if (!zip && !gzip) return new TextDecoder().decode(bytes)

  let total = 0
  let done = false
  let started = !zip
  const decoder = new TextDecoder()
  const text: string[] = []
  function collect(chunk: Uint8Array, final: boolean) {
    total += chunk.length
    checkSize(total, limit)
    text.push(decoder.decode(chunk, { stream: !final }))
    done = final
  }

  const reader = zip
    ? new Unzip((entry) => {
        if (started || !matches(entry.name)) return
        started = true
        if (entry.originalSize !== undefined) checkSize(entry.originalSize, limit)
        entry.ondata = (error, chunk, final) => {
          if (error) throw error
          collect(chunk, final)
        }
        entry.start()
      })
    : new Gunzip(collect)

  if (reader instanceof Unzip) reader.register(UnzipInflate)
  // Small compressed chunks also bound memory on unusually compressible input.
  for (let i = 0; i < bytes.length && !done; i += CHUNK) {
    reader.push(bytes.subarray(i, i + CHUNK), i + CHUNK >= bytes.length)
  }
  if (!started) return undefined
  if (!done) throw new Error('Incomplete compressed data in the OpenRocket file.')
  return text.join('')
}

/** OpenRocket saves plain XML, a gzip stream, or a ZIP with a design. */
export function readDesign(bytes: Uint8Array): string {
  const design = readText(bytes, (name) => /^(?:[^/]+\/)*[^/]+\.ork$/i.test(name), MAX_SIZE)
  if (design === undefined) throw new Error('No complete .ork design found in the archive.')
  return design
}

export function readEmbeddedCurve(bytes: Uint8Array, digest: string): string | undefined {
  // A design supplies a filename stem, never an archive path.
  if (!isZip(bytes) || !/^[a-z0-9_-]{1,128}$/i.test(digest)) return undefined
  const target = 'thrustcurves/' + digest.toLowerCase() + '.rse'
  return readText(
    bytes,
    (name) => {
      const path = name.toLowerCase()
      if (path === target) return true
      return (
        path.endsWith('/' + target) &&
        !path.startsWith('/') &&
        !path.includes('\\') &&
        !path.split('/').includes('..')
      )
    },
    MAX_CURVE_SIZE,
  )
}
