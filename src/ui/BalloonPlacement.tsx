import { useState, type PointerEvent } from 'react'
import { balloonHeight, compass, type Target } from '../flight/models'
import {
  directDistance,
  maxRadius,
  offsetLimit,
  offsets,
  polarPosition,
  radiusAtDistance,
} from '../flight/targetPlacement'
import { Numeric } from './Fields'
import './balloonPlacement.css'

interface Props {
  target: Target
  launchHeight: number
  update: (patch: Partial<Target>) => void
}

export function BalloonPlacement({ target, launchHeight, update }: Props) {
  const [polar, setPolar] = useState(true)
  const [lastAzimuth, setLastAzimuth] = useState(0)
  const [preview, setPreview] = useState<number | null>(null)
  const { radius, azimuth } = polarPosition(target, lastAzimuth)
  const angle = preview ?? azimuth
  const height = Math.abs(target.altitude - launchHeight)
  const minDistance = +height.toFixed(1)
  const limit = maxRadius(azimuth)
  const place = (r: number, direction = azimuth) => {
    setLastAzimuth(direction % 360)
    update(offsets(r, direction))
  }
  const pickAngle = (e: PointerEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const east = e.clientX - rect.left - rect.width / 2
    const north = rect.top + rect.height / 2 - e.clientY
    return Math.hypot(east, north) < 5 ? angle : Math.round(polarPosition({ east, north }).azimuth) % 360
  }
  return (
    <div className="balloonPlacement">
      <div className="placementMode" role="group" aria-label="Position from launch">
        <button type="button" aria-pressed={polar} onClick={() => setPolar(true)}>
          Radius &amp; angle
        </button>
        <button type="button" aria-pressed={!polar} onClick={() => setPolar(false)}>
          East / North
        </button>
      </div>
      <div className="positionFields">
        <button
          type="button"
          className="positionDial"
          role="slider"
          aria-label="Direction from launch"
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={+angle.toFixed(1)}
          aria-valuetext={angle.toFixed(1) + '° ' + compass(angle)}
          title="Click or drag to change the balloon’s direction from launch"
          onPointerDown={(e) => {
            if (e.button || !e.isPrimary || e.currentTarget.matches(':disabled')) return
            e.currentTarget.setPointerCapture(e.pointerId)
            setPreview(pickAngle(e))
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) setPreview(pickAngle(e))
          }}
          onPointerUp={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) place(radius, pickAngle(e))
          }}
          onLostPointerCapture={() => setPreview(null)}
          onKeyDown={(e) => {
            if (!e.key.startsWith('Arrow')) return
            e.preventDefault()
            e.stopPropagation()
            const sign = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : -1
            place(radius, (azimuth + sign * (e.shiftKey ? 10 : 1) + 360) % 360)
          }}
        >
          <svg viewBox="-44 -44 88 88" aria-hidden="true">
            <circle r="30" fill="var(--soft)" stroke="var(--edge)" strokeWidth="1" />
            <path d="M-30 0H30M0-30V30" stroke="var(--rail)" strokeDasharray="2 3" strokeWidth="1" />
            <text y="-37">N</text>
            <text x="38">E</text>
            <text y="38">S</text>
            <text x="-38">W</text>
            <g transform={'rotate(' + angle + ')'}>
              <path d="M0 0V-24" stroke="var(--ink)" strokeWidth="2" />
              <circle cy="-24" r="5.5" fill={target.color} stroke="var(--panel)" strokeWidth="1.5" />
            </g>
            <circle r="3.5" fill="var(--ink)" />
          </svg>
        </button>
        <div className="positionInputs">
          {polar ? (
            <>
              <Numeric
                label="Radius"
                unit="m"
                step={0.1}
                max={+limit.toFixed(1)}
                value={radius}
                change={(r) => place(r)}
              />
              <label className="field">
                <span>Azimuth</span>
                <Numeric
                  compact
                  label="Target azimuth"
                  unit="°"
                  step={0.1}
                  max={360}
                  value={angle}
                  change={(a) => place(radius, a)}
                />
              </label>
            </>
          ) : (
            <>
              {(['east', 'north'] as const).map((axis) => (
                <Numeric
                  key={axis}
                  label={axis === 'east' ? 'East' : 'North'}
                  unit="m"
                  min={-offsetLimit}
                  max={offsetLimit}
                  step={0.1}
                  value={(preview === null ? target : offsets(radius, angle))[axis]}
                  change={(value) => {
                    setLastAzimuth(azimuth)
                    update({ [axis]: value })
                  }}
                />
              ))}
            </>
          )}
        </div>
      </div>
      <Numeric
        label="Altitude"
        unit="m"
        min={balloonHeight / 2}
        value={target.altitude}
        change={(altitude) => update({ altitude })}
      />
      <Numeric
        label="Direct distance"
        unit="m"
        step={0.1}
        min={minDistance}
        max={+Math.hypot(limit, height).toFixed(1)}
        value={directDistance(target, launchHeight)}
        change={(distance) => place(distance === minDistance ? 0 : radiusAtDistance(distance, height))}
      />
      <p className="note">
        From launch to the balloon center. Minimum {height.toFixed(1)} m at this altitude.
      </p>
    </div>
  )
}
