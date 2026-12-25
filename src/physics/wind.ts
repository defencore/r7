import type { Config, Frame, Vec } from '../types.ts'
import { sampleTime } from './clock.ts'
import { bearing, scale } from './vector.ts'

// A repeatable game wind field. No random state or wall clock, so forecasting,
// seeking and contact probes all sample the same gust at the same place and time.
export function windSpeedAt(config: Config, position: Vec, time: number, version: number) {
  const { windSpeed, windSpeedAt1km, windGust } = config
  if (version < 19 || (windSpeedAt1km === undefined && !windGust)) return windSpeed
  const height = Math.min(1, Math.max(0, position.y / 1000))
  const mean = windSpeed + height * ((windSpeedAt1km ?? windSpeed) - windSpeed)
  if (!windGust) return mean
  const { x, y, z } = position
  const gust =
    0.6 * Math.sin(time * 1.7 + x * 0.013 + z * 0.01) +
    0.4 * Math.sin(time * 3.1 - y * 0.035 - z * 0.018)
  return Math.max(0, mean + windGust * gust)
}

export function sampleWind(config: Config, frame: Frame, version: number) {
  return windSpeedAt(config, frame.position, sampleTime(frame), version)
}

export function windVector(config: Config, position: Vec, time: number, version: number) {
  return scale(bearing(config.windAzimuth), windSpeedAt(config, position, time, version))
}
