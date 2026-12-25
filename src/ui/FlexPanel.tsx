import { useEffect, useMemo, useState } from 'react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import type { Recording } from '../flight/recorder'
import { finKey } from '../physics/fins'
import { DT, sampleTime } from '../physics/clock'
import { flexHistory, type FlexSample } from '../scene/flex'
import './flex.css'

function Outline({ run, index, response }: { run: Recording; index: number; response: FlexSample }) {
  const { rocket } = run.config
  const frame = run.frames[index]
  const scale = 420 / Math.max(rocket.length, 1e-6)
  const radius = Math.max(7, Math.min(17, (rocket.diameter * scale) / 2))
  const shoulder = Math.min(0.55, Math.max(0.04, rocket.noseLength / rocket.length))
  const y = (t: number) => 100 + 26 * response.bend * (1 - 6 * t * (1 - t))
  const contour = (t: number, side: number) =>
    [50 + 420 * t, y(t) + side * radius * Math.min(1, t / shoulder)].join(',')
  const stations = Array.from({ length: 49 }, (_, i) => i / 48)
  const shell = [...stations.map((t) => contour(t, -1)), ...stations.map((t) => contour(1 - t, 1))].join(
    ' ',
  )
  return (
    <svg
      className="flexOutline"
      viewBox="0 0 520 200"
      role="img"
      aria-label="Exaggerated side view of body flex and fin vibration"
    >
      {Array.from({ length: 11 }, (_, i) => (
        <path key={i} d={'M' + (50 + 42 * i) + ' 16v168'} stroke="currentColor" opacity="0.065" />
      ))}
      <path d="M18 100H502" stroke="currentColor" strokeDasharray="5 5" opacity=".42" />
      <path
        d={
          'M50 100l' +
          420 * shoulder +
          ' ' +
          -radius +
          'H470v' +
          radius * 2 +
          'H' +
          (50 + 420 * shoulder) +
          'Z'
        }
        fill="none"
        stroke="currentColor"
        opacity=".25"
        strokeDasharray="4 4"
      />
      {rocket.fins.flatMap((fin) => {
        const span = fin.points.reduce((max, p) => Math.max(Math.abs(p[1]), max), 1e-6)
        return Array.from({ length: fin.count }, (_, i) => {
          const key = finKey(fin.id, i + 1)
          if (frame.finFlow?.[key]?.detached) return null
          const face = Math.cos(fin.rotation + (i * 2 * Math.PI) / fin.count)
          const side = face < 0 ? -1 : 1
          const outline = fin.points.map(([aft, r]) => {
            const t = (fin.offset + aft) / rocket.length
            const u = Math.abs(r) / span
            const tip = u * u * response.flutter
            const x = 50 + 420 * t + tip * 12
            const vertical = y(t) + side * radius + face * u * Math.min(38, span * scale) + tip * 8
            return x + ',' + vertical
          })
          return (
            <polygon
              key={key}
              points={outline.join(' ')}
              fill="#ee782d"
              fillOpacity=".7"
              stroke="#cf601e"
              strokeWidth="1.3"
            />
          )
        })
      })}
      <polygon points={shell} fill="#159892" fillOpacity=".33" stroke="#10928b" strokeWidth="1.8" />
      <polyline
        points={stations.map((t) => contour(t, 0)).join(' ')}
        stroke="#10928b"
        strokeWidth="1.5"
        fill="none"
      />
    </svg>
  )
}

export function FlexPanel({
  run,
  index,
  seek,
}: {
  run: Recording
  index: number
  seek: (time: number) => void
}) {
  const { frames } = run
  const end = frames.length - 1
  const history = useMemo(() => flexHistory(frames), [frames, end])
  const [playing, setPlaying] = useState(false)
  useEffect(() => {
    if (!playing) return
    if (index >= end) {
      setPlaying(false)
      return
    }
    const handle = window.setTimeout(() => seek(frames[index + 1].time), 4000 * DT)
    return () => window.clearTimeout(handle)
  }, [playing, index, end, frames, seek])
  const response = history[index]
  const frame = frames[index]
  function jump(next: number) {
    setPlaying(false)
    seek(frames[next].time)
  }
  return (
    <section className="flexPanel" aria-label="Flex and flutter">
      <div className="flexHeading">
        <strong>Body flex &amp; fin flutter</strong>
        <span>Illustration · ¼×</span>
      </div>
      <Outline run={run} index={index} response={response} />
      <div className="flexScrub">
        <button
          type="button"
          className="outlined"
          aria-label={playing ? 'Pause flex replay' : 'Play flex replay'}
          disabled={!end}
          onClick={() => {
            if (index === end) seek(0)
            setPlaying(!playing)
          }}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button
          type="button"
          className="outlined"
          aria-label="Rewind flex replay"
          onClick={() => jump(0)}
        >
          <RotateCcw size={16} />
        </button>
        <input
          type="range"
          min={0}
          max={end}
          value={index}
          step={1}
          aria-label="Flex replay sample"
          onChange={(e) => jump(Number(e.currentTarget.value))}
        />
        <output>{sampleTime(frame).toFixed(2)} s</output>
      </div>
      <div className="flexChannels">
        <span>
          <i />
          Body bend <b>{Math.round(100 * response.bend)}%</b>
        </span>
        <span>
          <i />
          Fin motion <b>{Math.round(100 * response.flutter)}%</b>
        </span>
        <span>
          Dynamic pressure <b>{Math.round(100 * response.pressure)}%</b>
        </span>
      </div>
      <p className="note">
        Recorded lateral loads drive the bend. A simple oscillator illustrates flutter near this flight’s
        peak dynamic pressure. The percentages show relative motion and pressure. The display exaggerates
        movement and cannot predict damage or flutter onset. Playback leaves the flight unchanged.
      </p>
    </section>
  )
}
