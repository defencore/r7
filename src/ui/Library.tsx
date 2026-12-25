import { useRef, useState } from 'react'
import { Check, ChevronRight, Download, FolderOpen, Trash2, Upload } from 'lucide-react'
import { exampleFilename, parseRocket, parseMotors } from '../data'
import {
  appendImports,
  examples,
  withoutImports,
  writeCatalog,
  type Catalog,
  type CatalogItem,
} from '../data/catalog'
import { motorProfile } from '../physics/motor'
import type { Config, Motor, Rocket } from '../types'
import { Dialog, Thumbnail } from './Fields'
import './library.css'

const samples = import.meta.env.BASE_URL + 'examples/'
const itemName = (item: CatalogItem) =>
  'curve' in item ? item.manufacturer + ' ' + item.name : item.name

function Details({ item }: { item: CatalogItem }) {
  if ('curve' in item) {
    const { burnTime, totalImpulse } = motorProfile(item)
    return (
      <small>
        Ø {+(item.diameter * 1000).toFixed(1)} mm · {+(item.mass * 1000).toFixed(1)} g · {burnTime} s
        burn · {+totalImpulse.toPrecision(6)} N·s
      </small>
    )
  }
  return (
    <>
      <small>
        {Math.round(item.length * 1000)} mm long · Ø {+(item.diameter * 1000).toFixed(1)} mm ·{' '}
        {Math.round(item.dryMass * 1000)} g dry
      </small>
      <small>
        {item.embeddedMotor
          ? itemName(item.embeddedMotor) + ' from .ork'
          : (item.motor ?? 'Select a motor')}
        {' · '}
        {item.fins.filter((s) => s.freeform).length} Freeform Fin Sets
      </small>
    </>
  )
}

interface Props {
  close: () => void
  catalog: Catalog
  save: (data: Catalog) => void
  remove: (data: Catalog) => boolean
  use: (r: Rocket, m?: Motor) => void
  current: Config
  started: boolean
  importMode: boolean
}
export function Library({ close, catalog, save, remove, use, current, started, importMode }: Props) {
  const file = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [drag, setDrag] = useState(false)
  const [tab, setTab] = useState<keyof Catalog>('rockets')
  const [pending, setPending] = useState<'all' | CatalogItem | null>(null)
  const imports: CatalogItem[] = catalog[tab].slice(examples[tab].length).reverse()
  const active = tab === 'rockets' ? current.rocket : current.motor
  const kind = tab === 'rockets' ? 'rocket' : 'motor'
  const affectsSetup =
    !started && imports.some((item) => item.id === active.id && (pending === 'all' || item === pending))

  async function read(list: FileList | null) {
    if (!list?.length || busy) return
    // FileList is live. Keep every selection even after the file input is reset.
    const files = Array.from(list)
    setBusy(true)
    setMessage('')
    setError('')
    const added: Catalog = { rockets: [], motors: [] }
    try {
      for (const f of files) {
        // Revisions can share both a model name and a file name.
        if (/\.ork$/i.test(f.name)) {
          added.rockets.push({ ...(await parseRocket(f)), id: crypto.randomUUID(), sourceFile: f.name })
        } else if (/\.eng$/i.test(f.name)) {
          for (const motor of await parseMotors(f))
            added.motors.push({ ...motor, id: crypto.randomUUID(), sourceFile: f.name })
        } else throw new Error('Choose an .ork design or an .eng motor file.')
      }
      const next = appendImports(catalog, added)
      save(next)
      let note =
        'Imported ' +
        files.length +
        (files.length === 1 ? ' file.' : ' files.') +
        ' Select an item to use it.'
      try {
        writeCatalog(next)
      } catch {
        note += ' Storage is full or disabled. This import will last for this tab only.'
      }
      setMessage(note)
      setTab(added.rockets.length ? 'rockets' : 'motors')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function confirmRemoval() {
    if (!pending) return
    setPending(null)
    setMessage('')
    setError('')
    const next = withoutImports(catalog, tab, pending === 'all' ? undefined : pending.id)
    if (!remove(next)) {
      setError(
        'Could not save the change. Check browser storage and try again. Your library is unchanged.',
      )
      return
    }
    setMessage(
      pending === 'all' ? 'Cleared imported ' + tab + '.' : 'Removed ' + itemName(pending) + '.',
    )
  }

  function row(item: CatalogItem) {
    const name = itemName(item)
    const motor = 'curve' in item
    const selected = active.id === item.id
    const source = 'Import ' + item.importNumber + (item.sourceFile ? ' · ' + item.sourceFile : '')
    return (
      <div className="libraryItem" key={item.id}>
        <button
          className="librarySelect"
          onClick={() => (motor ? use(current.rocket, item) : use(item))}
        >
          {!motor && <Thumbnail rocket={item} />}
          <span>
            <b>
              {name}
              {selected && <Check size={16} aria-label="Selected" />}
            </b>
            {item.importNumber && (
              <small className="librarySource" title={source}>
                {source}
              </small>
            )}
            <Details item={item} />
          </span>
          <ChevronRight />
        </button>
        {item.importNumber ? (
          <button
            className="iconBtn libraryRemove"
            aria-label={'Remove ' + name + ', ' + source}
            title={'Remove ' + name + ' from library'}
            disabled={busy}
            onClick={() => setPending(item)}
          >
            <Trash2 />
          </button>
        ) : (
          !motor && (
            <a
              className="iconBtn"
              download
              title={'Download ' + name + '.ork'}
              aria-label={'Download ' + name + '.ork'}
              href={samples + exampleFilename(item)}
            >
              <Download />
            </a>
          )
        )}
      </div>
    )
  }

  return (
    <>
      <Dialog
        title={importMode ? 'Import files' : 'Rocket library'}
        icon={importMode ? <Upload /> : <FolderOpen />}
        close={close}
        wide
      >
        <input
          type="file"
          ref={file}
          aria-label="Rocket and motor files"
          accept=".ork,.eng"
          multiple
          hidden
          onChange={(e) => {
            read(e.target.files)
            e.target.value = ''
          }}
        />
        <button
          disabled={busy}
          onClick={() => file.current?.click()}
          className={'dropZone ' + (drag ? 'drag' : '')}
          onDragOver={(e) => {
            e.preventDefault()
            setDrag(true)
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDrag(false)
            read(e.dataTransfer.files)
          }}
        >
          <Upload />
          <span>
            <b>{busy ? 'Reading files…' : 'Drop files here or browse'}</b>
            <small>OpenRocket models (.ork) and RASP motor profiles (.eng)</small>
          </span>
        </button>
        {error && (
          <p className="warning" role="alert">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="success">
            {message}
          </p>
        )}
        <div className="tabs">
          <button aria-pressed={tab === 'rockets'} onClick={() => setTab('rockets')}>
            Rockets ({catalog.rockets.length})
          </button>
          <button aria-pressed={tab === 'motors'} onClick={() => setTab('motors')}>
            Motors ({catalog.motors.length})
          </button>
        </div>
        {imports.length > 0 && (
          <>
            <section className="libraryImports" aria-label={'Imported ' + tab}>
              <div className="libraryHeading">
                <h3>Imported ({imports.length})</h3>
                <button
                  className="libraryClear"
                  aria-label={'Clear imported ' + tab}
                  disabled={busy}
                  onClick={() => setPending('all')}
                >
                  <Trash2 /> Clear imported
                </button>
              </div>
              <div className="libraryList">{imports.map(row)}</div>
            </section>
            <h3 className="libraryExamples">R7 examples</h3>
          </>
        )}
        <div className="libraryList">{examples[tab].map(row)}</div>
        {tab === 'motors' && (
          <a className="textLink" href={samples + 'motors.eng'} download>
            <Download size={16} />
            Download example motor profiles
          </a>
        )}
        <p className="note">
          Selecting a model or motor starts a new setup. R7 examples use illustrative thrust curves.
          Imported files are processed in this browser.
        </p>
      </Dialog>
      {pending && (
        <Dialog
          title={pending === 'all' ? 'Clear imported ' + tab + '?' : 'Remove ' + kind + '?'}
          icon={<Trash2 />}
          close={() => setPending(null)}
        >
          <div className="libraryConfirm">
            {pending === 'all' ? (
              <p>
                Remove {imports.length} imported {imports.length === 1 ? kind : tab} from this browser?
              </p>
            ) : (
              <p>
                Remove <strong>{itemName(pending)}</strong> (import {pending.importNumber}
                {pending.sourceFile && ' · ' + pending.sourceFile}) from this browser?
              </p>
            )}
            {affectsSetup && (
              <p>
                {tab === 'rockets'
                  ? 'Your setup will switch to ' + examples.rockets[0].name + '.'
                  : 'Your setup will switch to another motor.'}
              </p>
            )}
            <p>R7 examples and recorded flights will stay available.</p>
            <div className="libraryActions">
              <button className="outlined" onClick={() => setPending(null)}>
                Cancel
              </button>
              <button className="primary" onClick={confirmRemoval}>
                {pending === 'all' ? 'Clear all' : 'Remove'}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  )
}
