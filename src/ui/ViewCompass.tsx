import { useImperativeHandle, useState, type Ref } from 'react'
import { compass } from '../flight/models'
import './viewCompass.css'

// Extend the fixed scale on both sides of north. A wrap only changes which
// copy is visible, so the tape stays continuous without animating backwards.
const extra = 8
const marks = Array.from({ length: 24 + 2 * extra + 1 }, (_, i) => {
  const degrees = ((i - extra) * 15 + 360) % 360
  const named = degrees % 45 === 0
  return (
    <div key={i} className={named ? 'compassTick compassPoint' : 'compassTick'}>
      <span>{named ? compass(degrees) : degrees + '°'}</span>
    </div>
  )
})

// The compass can follow the camera without re-rendering the rest of the UI.
export function ViewCompass({ ref }: { ref: Ref<(degrees: number) => void> }) {
  const [heading, setHeading] = useState<number>()
  useImperativeHandle(ref, () => setHeading, [])
  if (heading === undefined) return null
  const bearing = String(Math.round(heading) % 360).padStart(3, '0') + '°'
  return (
    <div className="viewCompass" role="img" aria-label={`Camera heading ${bearing} ${compass(heading)}`}>
      <div
        className="compassTape"
        style={{ transform: `translateX(calc(var(--step) * ${-extra - heading / 15}))` }}
      >
        {marks}
      </div>
      <span className="compassBearing">{bearing}</span>
    </div>
  )
}
