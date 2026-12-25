import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RotateCcw, RotateCw } from 'lucide-react'
import type { Recorder } from '../flight/recorder'
import { steeringBindings } from '../flight/keyboard'
import { angleSteps, directionError } from '../physics/angles'
import { Select } from './Fields'
import { LiveFinLoads } from './FinLoads'

const icons = { Q: RotateCcw, W: ArrowUp, E: RotateCw, A: ArrowLeft, S: ArrowDown, D: ArrowRight }
const stepName = (minutes: number) => (minutes % 60 === 0 ? minutes / 60 + '°' : minutes + '′')

function angleGap(degrees: number) {
  const minutes = Math.round(degrees * 60)
  return minutes < 60
    ? minutes + '′'
    : Math.floor(minutes / 60) + '°' + String(minutes % 60).padStart(2, '0') + '′'
}

export function Manual({ rec, update }: { rec: Recorder; update: () => void }) {
  const {
    frame,
    run: { config: c },
  } = rec
  if (c.control === 'off' || !c.finIds.length || frame.main || frame.drogue || frame.landed) return null
  const locked = rec.reviewing || rec.complete
  const guided = rec.started && frame.onGuide
  const aim = rec.angleTarget
  const cmd = rec.controls
  const live = locked || (rec.started && !rec.playing) ? (frame.servo?.target ?? cmd) : rec.input
  const fins = 'Fins ±' + +(cmd.power * c.finLimit).toFixed(1) + '°'
  const roll = +((((frame.bank % 360) + 540) % 360) - 180).toFixed(1)
  const rollRate =
    rec.started && !guided && frame.rotation
      ? +((frame.rotation.rate.roll * 180) / Math.PI).toFixed(1)
      : undefined
  const { model, speed, delayMs } = c.servo
  const response =
    model === 'instant' ? 'Instant' : speed + '°/s' + (model === 'delay' ? ' · ' + delayMs + ' ms' : '')
  return (
    <div className="manualPanel finConsole">
      <LiveFinLoads rec={rec} />
      {c.control === 'manual' && (
        <>
          <div className="manualInfo">
            <div className="row manualSettings">
              {locked ? (
                <span>{aim ? 'Angle hold' : fins}</span>
              ) : (
                <Select
                  compact
                  label="Manual steering"
                  value={aim ? 'angle' : 'fins'}
                  options={[
                    ['fins', fins],
                    ['angle', 'Angle hold'],
                  ]}
                  change={(value) => {
                    rec.setAngleMode(value === 'angle')
                    update()
                  }}
                />
              )}
              {locked ? (
                <b>{aim ? stepName(aim.stepMinutes) : cmd.power * 100 + '%'}</b>
              ) : aim ? (
                <Select
                  compact
                  label="Angle step"
                  value={String(aim.stepMinutes)}
                  options={angleSteps.map((minutes) => [String(minutes), stepName(minutes)])}
                  change={(v) => {
                    rec.setAngleStep(Number(v))
                    update()
                  }}
                />
              ) : (
                <Select
                  compact
                  label="Fin input level"
                  value={String(cmd.power)}
                  options={Array.from({ length: 10 }, (_, i) => [
                    String((i + 1) / 10),
                    (i + 1) * 10 + '%',
                  ])}
                  change={(v) => {
                    rec.input.power = Number(v)
                    update()
                  }}
                />
              )}
            </div>
            {aim ? (
              <div className="finStatus angleStatus">
                <span title="Angle between the nose and the requested direction">
                  Δ {angleGap(directionError(frame.direction, aim.direction))}
                </span>
                {locked ? (
                  <span>Replay</span>
                ) : (
                  <button
                    type="button"
                    title="Hold the current nose direction and roll"
                    onClick={() => {
                      rec.holdCurrent()
                      update()
                    }}
                  >
                    Hold here
                  </button>
                )}
              </div>
            ) : (
              <span className="finStatus">
                <span className="bank">Roll {roll}°</span>
                {rollRate === undefined ? (
                  <span title={guided ? 'Fins stay centered until guide exit' : 'Servo response'}>
                    {guided ? 'On guide' : response}
                  </span>
                ) : (
                  <span className="rollRate" title={'Current roll rate · Servo response ' + response}>
                    Rate {rollRate > 0 ? '+' : ''}
                    {rollRate}°/s
                  </span>
                )}
              </span>
            )}
          </div>
          <div className="keypad">
            {steeringBindings.map(([key, axis, direction, label]) => {
              const Icon = icons[key]
              return (
                <button
                  key={key}
                  type="button"
                  title={label + (aim ? ' by ' + stepName(aim.stepMinutes) : '') + ' (' + key + ')'}
                  aria-label={label}
                  aria-pressed={aim ? undefined : live[axis] * direction > 0}
                  disabled={locked || (!aim && rec.started && !rec.playing)}
                  onClick={
                    aim
                      ? () => {
                          rec.nudge(axis, direction)
                          update()
                        }
                      : undefined
                  }
                  onPointerDown={(e) => {
                    if (aim) return
                    e.currentTarget.setPointerCapture(e.pointerId)
                    rec.input[axis] = direction
                    update()
                  }}
                  onLostPointerCapture={() => {
                    if (aim) return
                    rec.input[axis] = 0
                    update()
                  }}
                >
                  <Icon />
                  {key}
                </button>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
