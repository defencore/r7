import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { profile } from '../scene/profile'
import type { Rocket } from '../types'

export function Thumbnail({ rocket }: { rocket: Rocket }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = canvas.current!.getContext('2d')!
    c.clearRect(0, 0, 200, 200)
    c.save()
    c.translate(101, 97)
    c.rotate(0.74)
    c.translate(0, 100)
    profile(c, rocket, 202)
    c.restore()
  }, [rocket])
  return (
    <span className="thumb">
      <canvas ref={canvas} width="200" height="200" />
    </span>
  )
}

export function Parachute({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.8"
      fill="none"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M2 11a10 9 0 0 1 20 0c-2-1.8-4.2-1.8-6.3 0a5.4 5.4 0 0 0-7.4 0C6 9.2 4 9.2 2 11Zm0 0 9 9m11-9-9 9M8.3 11C8.5 5 10.5 2 12 2s3.5 3 3.7 9L12 21Z" />
      <path d="M11 21h2" />
    </svg>
  )
}

type NumberProps = {
  label: string
  value: number
  unit?: string
  min?: number
  max?: number
  step?: number
  change: (v: number) => void
  compact?: boolean
}
export function Numeric({
  label,
  value,
  unit,
  min = 0,
  max = 10000,
  step = 1,
  change,
  compact,
}: NumberProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const digits = (String(step).split('.')[1] ?? '').length
  function commit() {
    if (draft?.trim() && Number.isFinite(Number(draft))) {
      change(Math.min(max, Math.max(min, +Number(draft).toFixed(digits))))
    }
    setDraft(null)
  }
  const content = (
    <span className="numeric">
      <input
        aria-label={label}
        type="number"
        min={min}
        max={max}
        step={step}
        value={draft ?? value.toFixed(digits)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setDraft(null)
        }}
        onBlur={commit}
      />
      {unit && <span>{unit}</span>}
    </span>
  )
  return compact ? (
    content
  ) : (
    <label className="field">
      <span>{label}</span>
      {content}
    </label>
  )
}

export function Slider(props: NumberProps) {
  const { label, value, min = 0, max = 100, change, step = 1 } = props
  const fill = ((value - min) / (max - min)) * 100
  return (
    <div className="sliderField">
      <Numeric {...props} />
      <input
        aria-label={label + ' slider'}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{
          background: `linear-gradient(90deg, var(--orange) ${fill}%, var(--rail) ${fill}%)`,
        }}
        onChange={(e) => change(e.currentTarget.valueAsNumber)}
        onPointerUp={(e) => e.currentTarget.blur()}
      />
    </div>
  )
}

export function Select<T extends string>({
  label,
  value,
  options,
  change,
  compact = false,
}: {
  label: string
  value: T
  options: [T, string][]
  change: (v: T) => void
  compact?: boolean
}) {
  const select = (
    <span className="selectField">
      <select
        aria-label={label}
        value={value}
        onChange={(e) => {
          change(e.target.value as T)
          e.target.blur()
        }}
      >
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <ChevronDown size={15} />
    </span>
  )
  return compact ? (
    select
  ) : (
    <label className="field">
      <span>{label}</span>
      {select}
    </label>
  )
}

export function Toggle({
  label,
  value,
  change,
}: {
  label: string
  value: boolean
  change: (value: boolean) => void
}) {
  return (
    <label className="switchRow">
      <span>{label}</span>
      <input role="switch" type="checkbox" checked={value} onChange={(e) => change(e.target.checked)} />
    </label>
  )
}

export function Dialog({
  title,
  icon,
  close,
  children,
  wide = false,
}: {
  title: string
  icon: ReactNode
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      aria-labelledby={id}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="dialogInner">
        <div className="dialogTitle">
          <h2 id={id}>
            {icon}
            {title}
          </h2>
          <button className="iconBtn" onClick={close} aria-label="Close">
            <X />
          </button>
        </div>
        <div className="dialogContent">{children}</div>
      </div>
    </dialog>
  )
}
