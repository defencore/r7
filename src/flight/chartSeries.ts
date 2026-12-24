// Only draw contiguous readings. Missing pressure or a rate without a prior
// pose must not produce a jump to zero, even inside a downsampled column.
export function chartSeries(values: readonly (number | undefined)[], width: number, absolute = false) {
  const stride = Math.max(1, Math.ceil(values.length / Math.max(1, width)))
  const segments: number[][] = []
  let minimum = Infinity
  let maximum = -Infinity
  let best = -Infinity
  let peak: number | undefined
  let i = 0
  while (i < values.length) {
    if (values[i] === undefined) {
      i++
      continue
    }
    const indices = [i]
    segments.push(indices)
    while (i < values.length && values[i] !== undefined) {
      let low = i,
        high = i
      const end = Math.min(values.length, i + stride)
      while (i < end && values[i] !== undefined) {
        const value = values[i]!
        if (value < values[low]!) low = i
        if (value > values[high]!) high = i
        const score = absolute ? Math.abs(value) : value
        if (score > best) {
          peak = i
          best = score
        }
        i++
      }
      minimum = Math.min(minimum, values[low]!)
      maximum = Math.max(maximum, values[high]!)
      const first = Math.min(low, high)
      if (first !== indices.at(-1)) indices.push(first)
      if (low !== high) indices.push(Math.max(low, high))
    }
    if (indices.at(-1) !== i - 1) indices.push(i - 1)
  }
  if (peak === undefined) return { segments, peak, minimum: 0, maximum: 0 }
  return { segments, peak, minimum, maximum }
}
