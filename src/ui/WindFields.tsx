import { RotateCcw } from 'lucide-react'
import type { Config } from '../types'
import { Numeric, Slider } from './Fields'

export type WindSettings = Pick<Config, 'windSpeed' | 'windAzimuth' | 'windSpeedAt1km' | 'windGust'>

export function WindFields({
  wind,
  change,
  inDialog = false,
}: {
  wind: WindSettings
  change: (patch: Partial<WindSettings>) => void
  inDialog?: boolean
}) {
  const { windSpeed, windAzimuth, windSpeedAt1km, windGust } = wind
  return (
    <>
      <Slider
        label={inDialog ? 'Speed' : 'Wind speed'}
        value={windSpeed}
        max={30}
        step={0.1}
        unit="m/s"
        change={(windSpeed) => change({ windSpeed })}
      />
      <Slider
        label={inDialog ? 'Direction' : 'Wind direction'}
        value={windAzimuth}
        max={360}
        unit="°"
        change={(windAzimuth) => change({ windAzimuth })}
      />
      <div className="subgroup">
        <Numeric
          label="Speed at 1 km"
          value={windSpeedAt1km ?? windSpeed}
          max={30}
          step={0.1}
          unit="m/s"
          change={(speed) => change({ windSpeedAt1km: speed === windSpeed ? undefined : speed })}
        />
        <Numeric
          label="Gust strength"
          value={windGust ?? 0}
          max={10}
          step={0.1}
          unit="m/s"
          change={(speed) => change({ windGust: speed || undefined })}
        />
        <p className="note siteHint">
          Set a different speed 1 km above the field or add smooth gusts over time.
        </p>
        <button
          type="button"
          className="outlined"
          disabled={windSpeedAt1km === undefined && !windGust}
          onClick={() => change({ windSpeedAt1km: undefined, windGust: undefined })}
        >
          <RotateCcw size={15} /> Restore steady wind
        </button>
      </div>
    </>
  )
}
