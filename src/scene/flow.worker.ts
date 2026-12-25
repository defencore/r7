import { FlowChannel, type FlowMode, height, width } from './flowDemo'

export type FlowRequest =
  | { type: 'profile'; id: number; mask?: Uint8Array }
  | { type: 'mode'; mode: FlowMode }
  | { type: 'run'; value: boolean }
  | { type: 'reset' | 'step' }

let channel: FlowChannel | undefined
let profile: Uint8Array | undefined
let profileId = 0
let mode: FlowMode = 'Speed'
let timer: number | undefined
let running = false

// Only the 34 kB image leaves this worker. No flight state is read here.
function paint(flow: FlowChannel) {
  const pixels = new Uint8ClampedArray(width * height * 4)
  const speed = mode === 'Speed'
  const center = speed ? [19, 158, 170] : [15, 32, 55]
  const low = speed ? [13, 28, 53] : [58, 221, 222]
  const high = speed ? [255, 222, 132] : [255, 140, 69]
  for (let i = 0; i < flow.u.length; i++) {
    const value = speed
      ? Math.min(1, flow.speed(i) - 1)
      : Math.tanh(mode === 'Pressure' ? 225 * flow.pressure[i] : 185 * flow.curl(i))
    const edge = value < 0 ? low : high
    for (let c = 0; c < 3; c++)
      pixels[4 * i + c] = flow.solid[i] ? 235 : center[c] + Math.abs(value) * (edge[c] - center[c])
    pixels[4 * i + 3] = 255
  }
  self.postMessage({ pixels, ticks: flow.ticks, profileId }, { transfer: [pixels.buffer] })
}

function schedule() {
  if (!running || !channel || timer !== undefined) return
  timer = self.setTimeout(() => {
    timer = undefined
    if (!running || !channel) return
    // Weak devices run the tunnel more slowly. Never catch up after hiding.
    const end = performance.now() + 4
    for (let step = 0; step < 12; step++) {
      channel.step()
      if (performance.now() >= end) break
    }
    paint(channel)
    schedule()
  }, 42)
}

function reset() {
  channel = new FlowChannel(profile)
  // Show an initial wake even when motion is reduced or playback is paused.
  for (let n = 0; n < 96; n++) channel.step()
  paint(channel)
  schedule()
}

self.onmessage = ({ data }: MessageEvent<FlowRequest>) => {
  switch (data.type) {
    case 'profile': {
      const { mask } = data
      profileId = data.id
      const previous = profile
      if (channel && (mask && previous ? mask.every((v, i) => v === previous[i]) : mask === previous)) {
        paint(channel)
        return
      }
      profile = mask
      reset()
      break
    }
    case 'mode':
      mode = data.mode
      if (channel) paint(channel)
      break
    case 'run':
      running = data.value
      if (!running) {
        clearTimeout(timer)
        timer = undefined
      } else schedule()
      break
    case 'reset':
      reset()
      break
    case 'step':
      if (channel) {
        channel.step()
        paint(channel)
      }
      break
  }
}
