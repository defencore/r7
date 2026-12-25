import { useMemo } from 'react'
import type { Recording } from '../flight/recorder'
import type { Frame } from '../types'
import { finKey } from '../physics/fins'
import { finSetLabels } from '../physics/finLabels'
import { missing } from '../physics/airflow'
import { DT } from '../physics'

// Use only the wake values from the recorded interval, including the last
// loaded interval of a detached blade. The demo has its own independent clock.
export function RecordedFlow({ run, sample }: { run: Recording; sample: Frame }) {
  const { fins } = run.config.rocket
  const labels = useMemo(() => finSetLabels(fins), [fins])
  const rows = useMemo(() => [...fins].sort((a, b) => a.offset - b.offset), [fins])
  const prev = run.frames[Math.round(sample.time / DT) - 1]
  const message =
    run.physicsVersion < 18
      ? 'This recording predates fin wake readings.'
      : rows.length < 2
        ? 'Inter-row wake readings require at least two fin rows.'
        : !prev || prev.onPad || prev.onGuide
          ? 'Wake readings begin after release.'
          : null
  return (
    <section className="recordedFlow" aria-label="Recorded fin wake">
      <strong>Fin wake · {run.config.rocket.name}</strong>
      {message ? (
        <p className="note">{message}</p>
      ) : (
        <>
          <p className="note">
            Rows run from nose to tail. Each bar shows the estimated dynamic pressure remaining after
            upstream wakes. 100% means no pressure loss.
          </p>
          {rows.map((row) => (
            <div className="wakeRow" key={row.id}>
              <span>{labels.get(row.id)}</span>
              <div>
                {Array.from({ length: row.count }, (_, i) => {
                  const key = finKey(row.id, i + 1)
                  const gone = missing(sample.finFlow?.[key], sample.time)
                  const ratio = sample.wake?.[key]?.pressureRatio ?? 1
                  const percent = (100 * ratio).toFixed(1) + '%'
                  return (
                    <div key={key} className="wakeCell">
                      <small>Fin {i + 1}</small>
                      <b>{gone ? 'Lost' : percent}</b>
                      <span>{!gone && <i style={{ width: percent }} />}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </>
      )}
    </section>
  )
}
