import { useLayoutEffect, useRef, useState } from 'react'
import { MapPin, MoveRight, RotateCcw } from 'lucide-react'
import type { Config } from '../types'
import { compass } from '../flight/models'
import { pressureLabel } from '../flight/atmosphere'
import { defaultSite, moveOnMap, setCoordinates, type SitePoint } from '../flight/site'
import { atlas } from '../scene/world'
import { Dialog, Numeric, Slider } from './Fields'
import { PlaceName } from './PlaceName'

type Location = SitePoint & Pick<Config, 'windSpeed' | 'windAzimuth' | 'siteAltitude'>

const degrees = (text: string) => {
  const normalized = text.trim().replace('−', '-').replace(',', '.')
  return /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(normalized) ? Number(normalized) : NaN
}

function pastePair(text: string) {
  // A single value can use a decimal comma. Split a comma-only pair
  // without whitespace only when the values are unambiguous.
  const raw = text.trim()
  if (Number.isFinite(degrees(raw))) return
  const pair = raw.split(/\s*;\s*|,\s+|\s+|,(?=[+−-])/)
  const values = pair.length === 1 ? raw.split(',') : pair
  if (values.length === 2 && values.every((value) => Number.isFinite(degrees(value))))
    return { Latitude: values[0], Longitude: values[1] }
}

const inputs = (point: SitePoint) => ({
  Latitude: point.siteLatitude.toFixed(6),
  Longitude: point.siteLongitude.toFixed(6),
})

// The field map is north-up at one meter per source pixel.
const fieldSize = 2048
const edge = fieldSize / 2
const meters = (fraction: number) => Math.max(-edge, Math.min(edge, Math.round(fraction * fieldSize)))
const mapPosition = (offset: number) => 50 + (offset / fieldSize) * 100 + '%'

export function Site({
  initial,
  close,
  apply,
}: {
  initial: Config
  close: () => void
  apply: (next: Location) => void
}) {
  const [siteAltitude, setSiteAltitude] = useState(initial.siteAltitude)
  const [wind, setWind] = useState({ windAzimuth: initial.windAzimuth, windSpeed: initial.windSpeed })
  const [anchor, setAnchor] = useState<SitePoint>(() => ({
    siteLatitude: initial.siteLatitude,
    siteLongitude: initial.siteLongitude,
    siteEast: initial.siteEast,
    siteNorth: initial.siteNorth,
  }))
  const [draft, setDraft] = useState(() => inputs(initial))
  // Preserve the original precision when editing just one field.
  const original = inputs(anchor)
  const latitude = draft.Latitude === original.Latitude ? anchor.siteLatitude : degrees(draft.Latitude)
  const longitude =
    draft.Longitude === original.Longitude ? anchor.siteLongitude : degrees(draft.Longitude)
  const invalid = !(Math.abs(latitude) <= 90)
    ? 'Latitude'
    : !(Math.abs(longitude) <= 180)
      ? 'Longitude'
      : undefined
  const point =
    invalid || (latitude === anchor.siteLatitude && longitude === anchor.siteLongitude)
      ? anchor
      : setCoordinates(anchor, latitude, longitude)
  function choose(next: SitePoint) {
    setAnchor(next)
    setDraft(inputs(next))
  }
  const dragStart = useRef<SitePoint>(anchor)
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const c = canvas.current!.getContext('2d')!
    c.drawImage(atlas(), 0, 0)
  }, [])
  const pick = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    const siteEast = meters((e.clientX - r.left) / r.width - 0.5)
    const siteNorth = meters(0.5 - (e.clientY - r.top) / r.height)
    choose(moveOnMap(dragStart.current, siteEast, siteNorth))
  }
  return (
    <Dialog title="Launch point & wind" icon={<MapPin />} close={close} wide>
      <div className="siteEditor">
        <div
          className="pickMap"
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return
            dragStart.current = point
            e.currentTarget.setPointerCapture(e.pointerId)
            pick(e)
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) pick(e)
          }}
          onPointerUp={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) pick(e)
          }}
        >
          <canvas
            ref={canvas}
            width={fieldSize}
            height={fieldSize}
            aria-label="Choose a launch point on the field map"
          />
          <b>N ↑</b>
          {!invalid && <PlaceName site={point} detail />}
          <span className="fieldOrigin" aria-hidden="true" />
          <MapPin
            className="sitePin"
            style={{ left: mapPosition(point.siteEast), top: mapPosition(-point.siteNorth) }}
          />
        </div>
        <div className="siteFields">
          <h3>Launch coordinates</h3>
          <p className="note siteHint" id="siteHint">
            Enter decimal degrees or paste a coordinate pair. South and west are negative.
          </p>
          {(['Latitude', 'Longitude'] as const).map((name) => (
            <label className="field" key={name}>
              <span>{name}</span>
              <span className="numeric">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={name}
                  aria-describedby="siteHint"
                  aria-invalid={invalid === name}
                  value={draft[name]}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setDraft({ ...draft, [name]: e.currentTarget.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                  }}
                  onPaste={(e) => {
                    const pair = pastePair(e.clipboardData.getData('text'))
                    if (pair) {
                      e.preventDefault()
                      setDraft(pair)
                    }
                  }}
                />
                <span>°</span>
              </span>
            </label>
          ))}
          {invalid && (
            <p role="alert" className="warning">
              {invalid === 'Latitude'
                ? 'Latitude must be between −90° and 90°.'
                : 'Longitude must be between −180° and 180°.'}
            </p>
          )}
          <Numeric
            label="Field elevation"
            value={siteAltitude}
            min={-500}
            max={9000}
            unit="m ASL"
            change={setSiteAltitude}
          />
          <p className="note siteHint">
            Standard pressure <b>{pressureLabel(siteAltitude)}</b>
          </p>
          <h3>
            Wind <MoveRight style={{ transform: 'rotate(' + (wind.windAzimuth - 90) + 'deg)' }} />{' '}
            {compass(wind.windAzimuth)}
          </h3>
          <Slider
            label="Speed"
            value={wind.windSpeed}
            min={0}
            max={30}
            step={0.1}
            unit="m/s"
            change={(windSpeed) => setWind({ ...wind, windSpeed })}
          />
          <Slider
            label="Direction"
            value={wind.windAzimuth}
            max={360}
            unit="°"
            change={(windAzimuth) => setWind({ ...wind, windAzimuth })}
          />
        </div>
      </div>
      <p className="note">Drag the pin to adjust the simulated launch point.</p>
      <div className="row siteActions">
        <button className="outlined" onClick={() => choose(defaultSite)}>
          <RotateCcw /> Default
        </button>
        <button
          className="primary"
          disabled={!!invalid}
          onClick={() => apply({ ...point, ...wind, siteAltitude })}
        >
          Apply settings
        </button>
      </div>
    </Dialog>
  )
}
