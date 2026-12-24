import { Gunzip, Unzip, UnzipInflate } from 'fflate'

/** OpenRocket saves either plain XML, a gzip stream, or a ZIP with rocket.ork
 * and optional images. Only decode the design, never the extra assets. */
const MAX_SIZE = 32 * 1024 * 1024
const CHUNK = 4096

function checkSize(size: number) {
  if (size > MAX_SIZE)
    throw new Error('OpenRocket files must be under 32 MB before and after decompression.')
}

export function readDesign(bytes: Uint8Array): string {
  checkSize(bytes.length)
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b
  const gzip = bytes[0] === 0x1f && bytes[1] === 0x8b
  if (!zip && !gzip) return new TextDecoder().decode(bytes)

  let total = 0
  let done = false
  let started = false
  const decoder = new TextDecoder()
  const text: string[] = []
  function collect(chunk: Uint8Array, final: boolean) {
    total += chunk.length
    checkSize(total)
    text.push(decoder.decode(chunk, { stream: !final }))
    done = final
  }

  const reader = zip
    ? new Unzip((entry) => {
        if (started || !/^(?:[^/]+\/)*[^/]+\.ork$/i.test(entry.name)) return
        started = true
        if (entry.originalSize !== undefined) checkSize(entry.originalSize)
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
  if (!done) throw new Error('No complete .ork design found in the archive.')
  return text.join('')
}
