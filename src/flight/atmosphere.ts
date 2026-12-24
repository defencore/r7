// Dry U.S. Standard Atmosphere, 1976, table 4 and equations 33a–b.
// https://ntrs.nasa.gov/citations/19770009539
export const MIN_PRESSURE_ALTITUDE_M = -1000
export const MAX_PRESSURE_ALTITUDE_M = 20000

const earthRadiusM = 6356766
const seaLevelK = 288.15
const seaLevelPa = 101325
const lapseKPerM = 0.0065
const dryAirGasConstant = 8314.32 / 28.9644
const gravityOverR = 9.80665 / dryAirGasConstant
const tropopauseM = 11000
const tropopauseK = seaLevelK - lapseKPerM * tropopauseM

function tropospherePa(heightM: number) {
  return seaLevelPa * (1 - (lapseKPerM * heightM) / seaLevelK) ** (gravityOverR / lapseKPerM)
}
const tropopausePa = tropospherePa(tropopauseM)

/** Reference static pressure in Pa for a geometric altitude from −1000 to 20000 m ASL. */
export function staticPressurePa(altitudeAslM: number): number | undefined {
  if (
    !Number.isFinite(altitudeAslM) ||
    altitudeAslM < MIN_PRESSURE_ALTITUDE_M ||
    altitudeAslM > MAX_PRESSURE_ALTITUDE_M
  )
    return undefined

  return standardAir(altitudeAslM).pressure
}

// The solver also runs without terrain. Hold conditions below the lower
// boundary and extend the last isothermal layer above the reference table.
export function standardAir(altitudeAslM: number) {
  const altitude = Math.max(MIN_PRESSURE_ALTITUDE_M, altitudeAslM)
  const heightM = (earthRadiusM * altitude) / (earthRadiusM + altitude)
  const temperature = seaLevelK - lapseKPerM * Math.min(heightM, tropopauseM)
  const pressure =
    heightM <= tropopauseM
      ? tropospherePa(heightM)
      : tropopausePa * Math.exp((-gravityOverR * (heightM - tropopauseM)) / tropopauseK)
  const thermal = dryAirGasConstant * temperature
  return { pressure, temperature, density: pressure / thermal, soundSpeed: Math.sqrt(1.4 * thermal) }
}

export function staticPressureHpa(altitudeAslM: number) {
  const pa = staticPressurePa(altitudeAslM)
  return pa === undefined ? undefined : pa / 100
}

export function pressureLabel(altitudeAslM: number) {
  const hpa = staticPressureHpa(altitudeAslM)
  return hpa === undefined ? 'Outside reference range' : hpa.toFixed(2) + ' hPa'
}
