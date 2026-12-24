import { useEffect, useMemo, useState } from 'react'
import { decodePlaces, nearestPlace, type Place } from '../flight/places'
import type { SitePoint } from '../flight/site'

let gazetteer: Promise<Place[]> | undefined
async function loadPlaces() {
  const response = await fetch(import.meta.env.BASE_URL + 'places.gz')
  if (!response.ok) throw new Error('Place names unavailable')
  return decodePlaces(new Uint8Array(await response.arrayBuffer()))
}

export function PlaceName({ site, detail = false }: { site: SitePoint; detail?: boolean }) {
  const [places, setPlaces] = useState<Place[]>()
  useEffect(() => {
    // The local index is optional. The coordinates work without it.
    gazetteer ??= loadPlaces().catch(() => {
      gazetteer = undefined
      return []
    })
    gazetteer.then(setPlaces)
  }, [])
  const { siteLatitude, siteLongitude } = site
  const place = useMemo(
    () => places && nearestPlace(places, siteLatitude, siteLongitude),
    [places, siteLatitude, siteLongitude],
  )
  if (!place) return null
  const { name, country, km } = place
  const location = name + ' · ' + country
  const distance = km < 0.1 ? '<0.1 km' : km.toFixed(1) + ' km'
  return (
    <span className="placeName" title={`Nearest place · ${location} · ${distance}`}>
      {detail ? location + (km > 1 ? ' · ' + distance : '') : (km > 3 ? 'Near ' : '') + name}
    </span>
  )
}
