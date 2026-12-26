import { ArrowLeft, ArrowRight, RotateCcw } from 'lucide-react'
import { finSetLabels } from '../physics/finLabels'
import { noseLength, noseProfile } from '../physics/outline'
import { finLimits, finShift } from '../vehicle/finPositions'
import { centerColors, centerMarks, type CenterMark, type CenterView } from '../scene/centers'
import type { Config, Frame, Rocket } from '../types'
import { Slider } from './Fields'
import './finPositions.css'

// Side view stays visible on phones where the drawer covers the launch pad.
function FinProfile({ rocket, marks }: { rocket: Rocket; marks: CenterMark[] }) {
  const { length, diameter, fins } = rocket
  const shoulder = noseLength(rocket)
  const radius = diameter / 2
  const nose = noseProfile(rocket).map(([r, x]) => [shoulder - x, r])
  let start = 0,
    end = length,
    height = radius
  for (const row of fins) {
    for (const [x, y] of row.points) {
      start = Math.min(start, row.offset + x)
      end = Math.max(end, row.offset + x)
      height = Math.max(height, radius + y)
    }
  }
  return (
    <div className="finProfile">
      <svg aria-hidden="true" viewBox={[start, -height, end - start, 2 * height].join(' ')}>
        {[1, -1].map((sign) => (
          <g key={sign} transform={'scale(1 ' + sign + ')'}>
            {fins.map((f) => (
              <polygon
                key={f.id}
                fill="var(--orange)"
                points={f.points.map(([x, y]) => [f.offset + x, radius + y].join(',')).join(' ')}
              />
            ))}
            <rect x={shoulder} y={0} width={length - shoulder} height={radius} />
            {nose.length > 0 && (
              <polygon fill="var(--orange)" points={[[shoulder, 0], ...nose].join(' ')} />
            )}
          </g>
        ))}
        {marks.map(({ label, fromNose }) => (
          <line
            key={label}
            x1={fromNose}
            x2={fromNose}
            y1={label === 'CG' ? -height : -radius}
            y2={label === 'CG' ? radius : height}
            vectorEffect="non-scaling-stroke"
            stroke={centerColors[label]}
            strokeWidth={3}
          />
        ))}
      </svg>
      <div className="row">
        <span>← Nose (−)</span>
        <span>Tail (+) →</span>
      </div>
      {marks.length > 0 && (
        <div className="centerReadings" role="group" aria-label="Centers from nose">
          {marks.map(({ label, fromNose }) => (
            <span key={label}>
              <i style={{ borderColor: centerColors[label] }} />
              <b>{label}</b> {label === 'CP' && '≈ '}
              {Math.round(fromNose * 1000)} mm
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

export function FinPositions({
  config,
  frame,
  view,
  change,
}: {
  config: Config
  frame: Frame
  view: CenterView
  change: (patch: Partial<Config>) => void
}) {
  const { rocket, finShiftMm } = config
  const labels = finSetLabels(rocket.fins)
  return (
    <>
      <FinProfile rocket={rocket} marks={centerMarks(config, frame, view)} />
      {rocket.fins.map((fin) => {
        const label = labels.get(fin.id) ?? fin.name
        const { min, max } = finLimits(rocket, fin)
        const value = finShift(config, fin)
        function set(mm: number) {
          if (mm !== value) change({ finShiftMm: { ...finShiftMm, [fin.id]: mm } })
        }
        return (
          <div className="finPosition" key={fin.id} role="group" aria-label={label + ' position'}>
            <div className="row">
              <div>
                <h4>{label}</h4>
                <small>{+(fin.offset * 1000).toFixed(2)} mm from nose</small>
              </div>
              <button
                type="button"
                className="iconBtn"
                disabled={!value}
                title={'Reset position · ' + label}
                aria-label={'Reset position · ' + label}
                onClick={() => set(0)}
              >
                <RotateCcw size={15} />
              </button>
            </div>
            {min === max ? (
              <p className="note">No room to slide this root along the body tube.</p>
            ) : (
              <div className="finShift">
                <button
                  type="button"
                  disabled={value <= min}
                  onClick={() => set(value - 1)}
                  title="1 mm toward nose"
                  aria-label={'Move forward 1 mm · ' + label}
                >
                  <ArrowLeft size={15} />
                </button>
                <Slider
                  compact
                  label={'Fin shift · ' + label}
                  value={value}
                  unit="mm"
                  min={min}
                  max={max}
                  change={set}
                />
                <button
                  type="button"
                  disabled={value >= max}
                  onClick={() => set(value + 1)}
                  title="1 mm toward tail"
                  aria-label={'Move back 1 mm · ' + label}
                >
                  <ArrowRight size={15} />
                </button>
              </div>
            )}
          </div>
        )
      })}
      <p className="note">Offsets are relative to the original model. Each arrow moves a row by 1 mm.</p>
      {rocket.fins.length > 1 && (
        <button
          className="outlined"
          type="button"
          disabled={!finShiftMm}
          onClick={() => change({ finShiftMm: undefined })}
        >
          <RotateCcw size={15} /> Reset all positions
        </button>
      )}
    </>
  )
}
