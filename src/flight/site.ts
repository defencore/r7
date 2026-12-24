import type { Config } from '../types.ts'

export type SitePoint = Pick<Config, 'siteEast' | 'siteNorth' | 'siteLatitude' | 'siteLongitude'>

export const defaultSite: SitePoint = {
  siteEast: 0,
  siteNorth: 0,
  siteLatitude: -12.04318,
  siteLongitude: -77.02824,
}

const edge = 1024
const radians = Math.PI / 180
const metersPerDegree = 6_371_000 * radians
const wrap = (d: number) => (d > 180 ? d - 360 : d < -180 ? d + 360 : d)

// Keep one longitude scale for the entire local field, even after moving north.
function eastScale(site: SitePoint) {
  const center = site.siteLatitude - site.siteNorth / metersPerDegree
  return Math.abs(center) + edge / metersPerDegree >= 90
    ? 0
    : metersPerDegree * Math.cos(center * radians)
}

export function moveOnMap(site: SitePoint, siteEast: number, siteNorth: number): SitePoint {
  const east = siteEast - site.siteEast
  const north = siteNorth - site.siteNorth
  const scale = eastScale(site)
  let siteLatitude = site.siteLatitude + north / metersPerDegree
  let siteLongitude = site.siteLongitude
  if (scale) {
    siteLongitude = wrap(siteLongitude + east / scale)
  } else if (east || north) {
    // A field crossing a pole needs distance and bearing from that pole.
    const sign = Math.sign(site.siteLatitude)
    const away = (90 - Math.abs(site.siteLatitude)) * metersPerDegree - sign * north
    siteLatitude = sign * (90 - Math.hypot(east, away) / metersPerDegree)
    siteLongitude = wrap(siteLongitude + Math.atan2(east, away) / radians)
  }
  return { siteEast, siteNorth, siteLatitude, siteLongitude }
}

export function setCoordinates(site: SitePoint, siteLatitude: number, siteLongitude: number): SitePoint {
  const scale = eastScale(site)
  const east = site.siteEast + wrap(siteLongitude - site.siteLongitude) * scale
  const north = site.siteNorth + (siteLatitude - site.siteLatitude) * metersPerDegree
  // The degree values remain exact. Only the marker snaps to a one-metre pixel.
  if (!scale || Math.abs(siteLatitude) === 90 || Math.max(Math.abs(east), Math.abs(north)) > edge + 1e-6)
    return { siteLatitude, siteLongitude, siteEast: 0, siteNorth: 0 }
  return {
    siteLatitude,
    siteLongitude,
    siteEast: Math.round(east) || 0,
    siteNorth: Math.round(north) || 0,
  }
}

export function formatSite({ siteLatitude, siteLongitude }: SitePoint): string {
  const lat = Math.abs(siteLatitude).toFixed(6) + '° ' + (siteLatitude < 0 ? 'S' : 'N')
  const lon = Math.abs(siteLongitude).toFixed(6) + '° ' + (siteLongitude < 0 ? 'W' : 'E')
  return lat + ' · ' + lon
}
