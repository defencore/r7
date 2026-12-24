import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react'
import type { Config } from '../types'
import type { LaunchProjection } from '../scene/launchProjection'

export type Aim = (key: string, coarse: boolean) => void

type Point = { x: number; y: number }
type Label = { anchor: Point; x: number; y: number; side: number; width: number }
export type LaunchLayout = { el: Label | null; az: Label | null }

// Keep the controls clear of the map and instruments, even when the pad
// moves behind them. The dots stay on the actual dials as the camera orbits.
export function placeLaunchControls(viewport: HTMLElement, projection: LaunchProjection): LaunchLayout {
  const { left, right, width, height } = projection
  const bounds = viewport.getBoundingClientRect()
  const card = width < 600 ? 104 : 124
  const blocked = Array.from(
    viewport.querySelectorAll('.attitudeCue,.zoomTools,.fieldMap,.wind,.manualPanel,.firstPerson'),
    (el) => {
      const rect = el.getBoundingClientRect()
      return { x: rect.left - bounds.left, y: rect.top - bounds.top, w: rect.width, h: rect.height }
    },
  )

  function place(axis: 'el' | 'az', preferred: number): Label | null {
    for (const dy of axis === 'el' ? [-22, -56, -92] : [-2, 30, -44, -84]) {
      for (const side of [preferred, -preferred]) {
        const points = side < 0 ? left : right
        const anchor = points[axis]
        if (!anchor.visible || anchor.y < 0 || anchor.y > height || anchor.x < 0 || anchor.x > width)
          continue
        const end = side * Math.max(side * points.edge.x + 18, side * anchor.x + 30)
        const x = Math.round(end - (side < 0 ? card : 0))
        const y = Math.round(anchor.y + dy)
        if (x < 8 || x + card > width - 8 || y < 90 || y > height - 25) continue
        if (
          blocked.some(
            (r) => x < r.x + r.w + 6 && x + card > r.x - 6 && y < r.y + r.h + 24 && y > r.y - 24,
          )
        )
          continue
        blocked.push({ x, y: y - 18, w: card, h: 36 })
        return { anchor, x, y, side, width: card }
      }
    }
    return null
  }
  // When the visible elevation dial is in profile, run its leader
  // outwards rather than across the airframe to the opposite side.
  const offset = left.el.x + right.el.x - left.edge.x - right.edge.x
  const el = place('el', offset > (right.edge.x - left.edge.x) * 0.35 ? 1 : -1)
  return { el, az: place('az', 1) }
}

function Readout({ label, children }: { label?: Label | null; children: React.ReactNode }) {
  if (label === null) return null
  const { x, y, width, side, anchor } = label ?? { x: 0, y: 0, width: 124, side: 1, anchor: null }
  const end = side < 0 ? x + width : x
  return (
    <>
      {anchor && (
        <svg className="aimLeader" aria-hidden="true">
          <path d={`M${anchor.x} ${anchor.y} L${end - side * 14} ${y} H${end}`} />
          <circle cx={anchor.x} cy={anchor.y} r="3.5" />
        </svg>
      )}
      <div className="aimReadout" style={label ? { left: x, top: y, width } : undefined}>
        {children}
      </div>
    </>
  )
}

export function LaunchControls({
  config,
  aim,
  layout,
}: {
  config: Config
  aim: Aim
  layout: LaunchLayout | null
}) {
  const button = (key: string, label: string, icon: React.ReactNode, disabled = false) => (
    <button
      type="button"
      aria-label={label}
      title={label + ' (' + key + ')'}
      aria-keyshortcuts={key}
      disabled={disabled}
      onClick={(e) => aim(key, e.shiftKey)}
    >
      {icon}
    </button>
  )
  return (
    <div
      className={'launchControls' + (layout ? '' : ' detached')}
      role="group"
      aria-label="Launch direction"
    >
      <Readout label={layout?.el}>
        {button('ArrowDown', 'Lower elevation', <ChevronDown />, config.elevation <= 0)}
        <span title="Elevation">
          <small>EL</small>
          {config.elevation}°
        </span>
        {button('ArrowUp', 'Raise elevation', <ChevronUp />, config.elevation >= 90)}
      </Readout>
      <Readout label={layout?.az}>
        {button('ArrowLeft', 'Turn left', <ChevronLeft />)}
        <span title="Azimuth">
          <small>AZ</small>
          {String(config.azimuth).padStart(3, '0')}°
        </span>
        {button('ArrowRight', 'Turn right', <ChevronRight />)}
      </Readout>
    </div>
  )
}
