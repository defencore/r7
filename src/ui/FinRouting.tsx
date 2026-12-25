import { Check, RotateCcw, Split } from 'lucide-react'
import { hingePercent } from '../physics/outline'
import { pairedRouting, routingFor, splitControls } from '../physics/routing'
import type { Config, FinAssignment, FinAxis, FinRouting, Fins } from '../types'
import { Select, Slider } from './Fields'

type Update = (patch: Partial<Config>) => void
const controls = [
  ['pitch', 'Pitch', 'W/S'],
  ['yaw', 'Yaw', 'A/D'],
  ['roll', 'Roll', 'Q/E'],
] as const
const assignments: [FinAssignment, string][] = [
  ['pitch', 'Pitch · W/S'],
  ['yaw', 'Yaw · A/D'],
  ['roll', 'Roll · Q/E'],
  ['off', 'Off'],
  ['-pitch', 'Reverse pitch'],
  ['-yaw', 'Reverse yaw'],
  ['-roll', 'Reverse roll'],
]

function Assignments({
  fin,
  label,
  routing,
  update,
}: {
  fin: Fins
  label: string
  routing: FinRouting
  update: (value: FinRouting) => void
}) {
  if ('pairs' in routing) {
    const { pairs } = routing
    return pairs.map((value, i) => {
      const group = fin.count % 2 ? 'Fin ' + (i + 1) : `Pair ${i + 1} + ${i + 1 + fin.count / 2}`
      return (
        <label key={i} className="finPair">
          {group}
          <Select
            compact
            label={group + ' · ' + label}
            value={value}
            options={assignments}
            change={(next) => update({ pairs: pairs.map((item, j) => (i === j ? next : item)) })}
          />
        </label>
      )
    })
  }

  const { axes } = routing
  function toggle(axis: FinAxis) {
    const next = axes.includes(axis) ? axes.filter((a) => a !== axis) : [...axes, axis]
    update({ axes: next })
  }
  return (
    <div className="finRouteAxes" role="group" aria-label={'Control axes · ' + label}>
      {controls.map(([axis, name, keys]) => {
        const active = axes.includes(axis)
        const last = active && axes.length === 1
        return (
          <button
            key={axis}
            type="button"
            aria-label={name + ' · ' + label}
            aria-pressed={active}
            title={
              last ? 'Select another axis first, or uncheck the set to disable it.' : name + ' · ' + keys
            }
            disabled={last}
            onClick={() => toggle(axis)}
          >
            <span>
              {active && <Check aria-hidden="true" />}
              {name}
            </span>
            <small>{keys}</small>
          </button>
        )
      })}
    </div>
  )
}

export function FinSets({
  config,
  sets,
  labels,
  change,
}: {
  config: Config
  sets: Fins[]
  labels: Map<string, string>
  change: Update
}) {
  const { finIds, finRouting } = config
  const split = sets.length === 2
  function setRoute(id: string, route: FinRouting) {
    const next = { ...finRouting, [id]: route }
    if ('axes' in route && route.axes.length === controls.length) delete next[id]
    change({ finRouting: Object.keys(next).length ? next : undefined })
  }
  return (
    <>
      {split && <h4>Freeform Fin Sets</h4>}
      <div className="finPresets">
        {split ? (
          <button
            type="button"
            className="outlined"
            title="Enable both sets. Use the first for pitch and yaw and the second for roll."
            onClick={() => change(splitControls(sets[0], sets[1]))}
          >
            <Split aria-hidden="true" />
            Split controls
          </button>
        ) : (
          <h4>Freeform Fin Sets</h4>
        )}
        <button
          type="button"
          disabled={!finRouting}
          title="Restore automatic control on all three axes for each selected set."
          onClick={() => change({ finRouting: undefined })}
        >
          <RotateCcw aria-hidden="true" />
          Reset controls
        </button>
      </div>
      {sets.map((fin) => {
        const label = labels.get(fin.id) ?? fin.name
        const selected = finIds.includes(fin.id)
        const routing = routingFor(config, fin)
        const update = (value: FinRouting) => setRoute(fin.id, value)
        return (
          <div key={fin.id} className="finSet">
            <div className="finSetHeader">
              <label className="check">
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={(e) =>
                    change({
                      finIds: e.currentTarget.checked
                        ? [...finIds, fin.id]
                        : finIds.filter((id) => id !== fin.id),
                    })
                  }
                />
                {label} · {fin.count} {fin.count === 1 ? 'fin' : 'fins'}
              </label>
              {selected && (
                <Select
                  compact
                  label={'Routing · ' + label}
                  value={'axes' in routing ? 'auto' : 'pairs'}
                  options={[
                    ['auto', 'Auto'],
                    ['pairs', fin.count % 2 ? 'By fin' : 'By pair'],
                  ]}
                  change={(mode) =>
                    update(
                      mode === 'pairs' ? pairedRouting(fin) : { axes: controls.map(([axis]) => axis) },
                    )
                  }
                />
              )}
            </div>
            {selected && (
              <>
                <Assignments fin={fin} label={label} routing={routing} update={update} />
                <div className="finHinge">
                  <span>Hinge</span>
                  <Slider
                    compact
                    label={'Hinge position · ' + label}
                    unit="%"
                    value={hingePercent(fin, config.hingePercent)}
                    change={(value) =>
                      change({ hingePercent: { ...config.hingePercent, [fin.id]: value } })
                    }
                  />
                </div>
              </>
            )}
          </div>
        )
      })}
    </>
  )
}
