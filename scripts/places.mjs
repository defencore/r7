// Run with node scripts/places.mjs /path/to/cities5000.zip
// GeoNames https://download.geonames.org/export/dump/cities5000.zip
// CC BY 4.0 https://creativecommons.org/licenses/by/4.0/
// Filter, round and sort the city names and coordinates for offline lookup.
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync, strFromU8, strToU8, unzipSync } from 'fflate'

const file = process.argv[2]
if (!file) throw new Error('Usage: node scripts/places.mjs /path/to/cities5000.zip')
const data = unzipSync(readFileSync(file), {
  filter: (entry) => entry.name === 'cities5000.txt',
})['cities5000.txt']
if (!data) throw new Error('Expected cities5000.txt in the archive.')

// Skip city sections, historical, abandoned and destroyed places.
const excluded = new Set(['PPLX', 'PPLH', 'PPLCH', 'PPLQ', 'PPLW'])
const round = (degrees) => Math.round(Number(degrees) * 10000) / 10000
const capitals = new Set()
const rows = []
for (const line of strFromU8(data).split(/\r?\n/)) {
  if (!line) continue
  const [id, name, , , lat, lon, kind, code, country] = line.split('\t', 9)
  if (kind !== 'P' || excluded.has(code) || /\bDUPLICATE OF\b/i.test(name)) continue
  if (
    !name ||
    !/^[A-Z]{2}$/.test(country) ||
    !lat ||
    !lon ||
    !(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)
  )
    throw new Error('Invalid GeoNames record ' + id)
  if (code === 'PPLC') capitals.add(country + ':' + name)
  rows.push([round(lat), round(lon), name, country])
}
// Some numbered capital districts such as Paris 04 Hôtel-de-Ville use PPL.
// Drop them only when their parent city is also in this country.
const places = rows.filter(([, , name, country]) => {
  const district = name.match(/^(.+) \d{2} /)
  return !district || !capitals.has(country + ':' + district[1])
})
if (!places.length) throw new Error('No populated places found.')
places.sort((a, b) => a[0] - b[0] || a[1] - b[1])
const compressed = gzipSync(strToU8(JSON.stringify(places)), { level: 9, mtime: 0 })
writeFileSync(new URL('../public/places.gz', import.meta.url), compressed)
console.log(places.length + ' places, ' + compressed.length + ' bytes')
