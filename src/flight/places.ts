import { gunzipSync, strFromU8 } from 'fflate'

// GeoNames cities5000, sorted by latitude by scripts/places.mjs.
export type Place = [latitude: number, longitude: number, name: string, country: string]

export function decodePlaces(bytes: Uint8Array): Place[] {
  // Some servers send the asset with Content-Encoding: gzip and the browser
  // has already decompressed it by the time we receive the response.
  return JSON.parse(strFromU8(bytes[0] === 0x1f ? gunzipSync(bytes) : bytes))
}

const radians = Math.PI / 180
const earthKm = 6371
const radiusKm = 25
const latitudeRange = radiusKm / earthKm / radians

export function nearestPlace(places: Place[], latitude: number, longitude: number) {
  // Find the first latitude in range, then compare great-circle distances
  // within this narrow band. The sine handles both sides of the date line.
  let start = 0
  let end = places.length
  while (start < end) {
    const mid = Math.floor((start + end) / 2)
    if (places[mid][0] < latitude - latitudeRange) start = mid + 1
    else end = mid
  }
  const cosLat = Math.cos(latitude * radians)
  let closest: Place | undefined
  let best = Math.sin(radiusKm / (2 * earthKm)) ** 2
  for (let i = start; i < places.length; i++) {
    const [lat, lon] = places[i]
    if (lat > latitude + latitudeRange) break
    const h =
      Math.sin(((lat - latitude) * radians) / 2) ** 2 +
      cosLat * Math.cos(lat * radians) * Math.sin(((lon - longitude) * radians) / 2) ** 2
    if (h <= best) {
      best = h
      closest = places[i]
    }
  }
  if (!closest) return
  return { name: closest[2], country: closest[3], km: 2 * earthKm * Math.asin(Math.sqrt(best)) }
}
