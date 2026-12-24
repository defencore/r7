import { useEffect, useId, useRef, useState } from 'react'
import { Route } from 'lucide-react'
import type { View } from '../scene/camera'
import './predictionControls.css'

type Props = { view: View; change: (patch: Partial<View>) => void }

const layers = [
  ['showPrediction', 'Rocket forecast'],
  ['showTargetPaths', 'Balloon paths'],
] as const

export function PredictionSwitches({ view, change }: Props) {
  return layers.map(([key, label]) => (
    <label className="switchRow" key={key}>
      <span>
        {label}
        {key === 'showTargetPaths' && <small> · 15 s</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={view[key]}
        onChange={(e) => change({ [key]: e.target.checked })}
      />
    </label>
  ))
}

export function PredictionControls({ view, change }: Props) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    if (!open) return
    const control = trigger.current!.parentElement!
    function outside(e: Event) {
      if (!e.composedPath().includes(control)) setOpen(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
      trigger.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])
  return (
    <span className="predictionControl">
      <button
        type="button"
        ref={trigger}
        className="glass"
        aria-label="Predicted paths"
        title="Predicted paths"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        data-active={view.showPrediction || view.showTargetPaths}
        onClick={() => setOpen(!open)}
      >
        <Route />
      </button>
      {open && (
        <span className="predictionMenu" id={id} role="group" aria-label="Predicted paths">
          <PredictionSwitches view={view} change={change} />
        </span>
      )}
    </span>
  )
}
