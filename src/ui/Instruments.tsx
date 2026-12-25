import { useId } from 'react'
import { compass } from '../flight/models'
import type { Frame } from '../types'
import type { Orientation } from '../scene/orientation'
import './instruments.css'

const rad = Math.PI / 180

export function AttitudeCue({ angles, frame }: { angles: Orientation; frame: Frame }) {
  const clip = useId()
  const { upAngle, elevation } = angles
  const vertical = Math.abs(elevation) > 87
  const x = Math.sin(upAngle * rad) * 33
  const y = -Math.cos(upAngle * rad) * 33
  const horizon = 62 * Math.sin(elevation * rad)
  const noseDirection = elevation >= 0 ? 'UP' : 'DOWN'
  // The final frame still represents motion immediately before contact.
  const climb = frame.velocity.y
  return (
    <div
      className="attitudeCue"
      role="img"
      aria-label={
        'Rocket pitch ' +
        Math.round(elevation) +
        ' degrees, vertical speed ' +
        climb.toFixed(1) +
        ' meters per second'
      }
      title="Rocket attitude from the tail. Arrows indicate world up and down in the rocket’s frame."
    >
      <div className="cuePitch">
        PITCH {elevation >= 0.5 ? '+' : ''}
        {Math.round(elevation)}°
      </div>
      <svg viewBox="-66 -66 132 132">
        <defs>
          <clipPath id={clip}>
            <circle r="62" />
          </clipPath>
        </defs>
        <g clipPath={'url(#' + clip + ')'}>
          <circle r="62" fill="#277dbe" />
          <g transform={'rotate(' + upAngle + ')'}>
            <rect x="-63" y={horizon} width="126" height="126" fill="#9b5d37" />
            <path d={'M-62 ' + horizon + 'h124'} stroke="#fff" strokeWidth="2.8" />
            {!vertical && (
              <path
                d="M-6-54 0-59 6-54M-6 54 0 59 6 54"
                fill="none"
                stroke="white"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="4"
              />
            )}
          </g>
          <g
            fontSize="14"
            fontWeight="850"
            textAnchor="middle"
            dominantBaseline="central"
            fill="#fff"
            stroke="#19283ab3"
            strokeWidth="3"
            paintOrder="stroke"
          >
            {vertical ? (
              <text y="-24">{noseDirection}</text>
            ) : (
              <>
                <text x={x} y={y}>
                  UP
                </text>
                <text textLength="38" lengthAdjust="spacingAndGlyphs" x={-x} y={-y}>
                  DOWN
                </text>
              </>
            )}
          </g>
          <path
            d="M-9 0H-4L0 5 4 0H9"
            stroke="#263241"
            strokeWidth="7"
            strokeLinejoin="round"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M-9 0H-4L0 5 4 0H9"
            stroke="#ffd363"
            strokeWidth="4"
            strokeLinejoin="round"
            strokeLinecap="round"
            fill="none"
          />
          {vertical && (
            <text textAnchor="middle" fill="#fff" y="33" fontSize="16" fontWeight="750">
              {Math.abs(Math.round(elevation))}°
            </text>
          )}
        </g>
        <circle r="63" fill="none" stroke="#fff" strokeWidth="4" />
      </svg>
      <div>
        {climb > 0.05 ? '↑' : climb < -0.05 ? '↓' : '–'} {Math.abs(climb).toFixed(1)} m/s
      </div>
    </div>
  )
}

export function AngleReadouts({
  frame,
  azimuth,
  compact = false,
}: {
  frame: Frame
  azimuth: number
  compact?: boolean
}) {
  const { direction: d, bank } = frame
  const pitch = Math.round((Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180) / Math.PI)
  const heading =
    Math.round(
      Math.hypot(d.x, d.z) > 0.001 ? ((Math.atan2(d.x, -d.z) * 180) / Math.PI + 360) % 360 : azimuth,
    ) % 360
  const roll = Math.round((((bank % 360) + 540) % 360) - 180)
  return (
    <>
      <span>
        HDG{' '}
        <b>
          {String(heading).padStart(3, '0')}°{!compact && ' ' + compass(heading)}
        </b>
      </span>
      <span>
        PIT <b>{pitch}°</b>
      </span>
      <span>
        ROL <b>{roll}°</b>
      </span>
    </>
  )
}

export function Instruments({
  frame,
  azimuth,
  angles,
  free,
}: {
  frame: Frame
  azimuth: number
  angles: Orientation
  free: boolean
}) {
  const { elevation, upAngle } = angles
  const interval = 10
  const base = Math.round(elevation / interval) * interval
  return (
    <div className="instruments">
      <div className="readouts">
        {free ? (
          <span>
            Drag to look around · <b>Lock to align</b>
          </span>
        ) : (
          <AngleReadouts frame={frame} azimuth={azimuth} />
        )}
      </div>
      <svg
        className="horizon"
        viewBox="-140 -110 280 220"
        fill="none"
        stroke="white"
        strokeWidth="1.5"
        aria-label="Rocket pitch ladder"
      >
        {!free && Math.abs(elevation) <= 87 && (
          <g transform={'rotate(' + upAngle + ')'}>
            {[-2, -1, 0, 1, 2].map((offset) => {
              const mark = base + offset * interval
              const dy = (elevation - mark) * 5
              if (Math.abs(mark) > 90 || Math.abs(dy) > 90) return null
              return (
                <g key={offset} transform={'translate(0 ' + dy + ')'}>
                  <path
                    d={mark === 0 ? 'M-88 0H-35M35 0H88' : 'M-72 5V0H-35M35 0H72V5'}
                    strokeDasharray={mark < 0 ? '5 4' : 'none'}
                  />
                  <text
                    x="0"
                    y="4"
                    transform={'translate(' + (mark === 0 ? 102 : 88) + ' 0) rotate(' + -upAngle + ')'}
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight="750"
                    stroke="none"
                    fill="white"
                  >
                    {mark}°
                  </text>
                </g>
              )
            })}
          </g>
        )}
        <path
          d="M-25 0H-10L0 8 10 0H25"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cy="-2" r="2" fill="white" />
      </svg>
    </div>
  )
}
