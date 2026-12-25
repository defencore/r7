import { timeAtTick } from '../physics/clock'
import { componentPeaks } from '../flight/componentPeaks'
import type { Recording } from '../flight/recorder'
import { loads } from '../physics/loads'
import type { Frame } from '../types'
import { LoadSummary } from './FinLoads'
import './componentLoads.css'

function forceText(force: number) {
  if (force < 1e-9) return '0.000 N'
  return force < 0.0005 ? '<0.001 N' : force.toFixed(3) + ' N'
}

export function ComponentLoads({
  run,
  sample,
  seek,
}: {
  run: Recording
  sample: Frame
  seek: (time: number) => void
}) {
  const { config, frames } = run
  const peaks = componentPeaks(config, frames)
  return (
    <>
      <LoadSummary frame={sample} />
      <table
        className="componentTable"
        data-shared-g={run.physicsVersion < 14}
        aria-label="Estimated component loads"
      >
        <thead>
          <tr>
            <th>Component</th>
            <th>{run.physicsVersion >= 14 ? 'Local g' : 'Body g'}</th>
            <th>Attachment force</th>
            <th>Peak force</th>
          </tr>
        </thead>
        <tbody>
          {loads(config, sample).map((part, i) => {
            const peak = peaks[i]
            const time = timeAtTick(frames, peak.time).toFixed(2) + ' s'
            const name = i + 1 + '. ' + part.name
            return (
              <tr key={i}>
                <td>
                  <small>{i + 1}. </small>
                  <span>{part.name}</span>
                </td>
                <td>{part.g.toFixed(2)} g</td>
                <td>{forceText(part.force)}</td>
                <td>
                  {peak.force >= 1e-9 ? (
                    <button
                      className="componentPeak"
                      aria-label={'View peak for ' + name + ' at ' + time + ', ' + forceText(peak.force)}
                      aria-current={sample.time === peak.time ? 'time' : undefined}
                      onClick={() => seek(peak.time)}
                    >
                      <span>{forceText(peak.force)}</span>
                      <small>{time}</small>
                    </button>
                  ) : (
                    '0.000 N'
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="note">
        Select a peak to see its first occurrence in the recording. Component numbers match the CSV.
        {config.launcher === 'air'
          ? ' The initial 0 g is a reference before the first interval.'
          : ' Peaks include the initial support load on the launcher.'}
      </p>
      <p className="note">
        {run.physicsVersion >= 14
          ? 'Local g includes rotation at each component’s center of mass. The summary above shows the load at the vehicle’s center of mass. '
          : 'Body g is shared by all parts. '}
        Attachment force estimates the net load transferred by each component. These estimates exclude
        bending, vibration and ground impact.
        {config.recovery !== 'off' &&
          (config.rocket.parts.some((part) => part.type === 'parachute')
            ? ' All canopy drag is assigned to the first parachute component.'
            : ' Canopy drag affects the flight but this design has no parachute component to report its load.')}
      </p>
    </>
  )
}
