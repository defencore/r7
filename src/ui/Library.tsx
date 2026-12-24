import { useRef, useState } from 'react'
import { Check, ChevronRight, Download, FolderOpen, Upload } from 'lucide-react'
import { exampleFilename, rockets, motors, parseRocket, parseMotors } from '../data'
import { motorProfile } from '../physics/motor'
import type { Motor, Rocket } from '../types'
import { Dialog, Thumbnail } from './Fields'

export interface Catalog {
  rockets: Rocket[]
  motors: Motor[]
}
export function readCatalog(): Catalog {
  try {
    const user = JSON.parse(localStorage.getItem('r7.library.v1') ?? 'null')
    if (user) return { rockets: [...rockets, ...user.rockets], motors: [...motors, ...user.motors] }
  } catch {
    /* Local storage may be disabled. */
  }
  return { rockets, motors }
}

interface Props {
  close: () => void
  catalog: Catalog
  save: (data: Catalog) => void
  use: (r: Rocket, m?: Motor) => void
  current: Rocket
  importMode: boolean
}
export function Library({ close, catalog, save, use, current, importMode }: Props) {
  const file = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [drag, setDrag] = useState(false)
  const [tab, setTab] = useState<'rockets' | 'motors'>('rockets')
  async function read(list: FileList | null) {
    if (!list?.length || busy) return
    setBusy(true)
    setMessage('')
    setError('')
    const added: Catalog = { rockets: [], motors: [] }
    try {
      for (const f of list) {
        if (/\.ork$/i.test(f.name)) added.rockets.push(await parseRocket(f))
        else if (/\.eng$/i.test(f.name)) added.motors.push(...(await parseMotors(f)))
        else throw new Error('Choose an .ork design or an .eng motor file.')
      }
      // Imported copies receive separate IDs so a user's revisions can coexist.
      for (const item of [...added.rockets, ...added.motors]) item.id = crypto.randomUUID()
      const next = {
        rockets: [...catalog.rockets, ...added.rockets],
        motors: [...catalog.motors, ...added.motors],
      }
      save(next)
      let note =
        'Imported ' +
        added.rockets.length +
        ' models and ' +
        added.motors.length +
        ' motors. Select an item below to use it.'
      try {
        localStorage.setItem(
          'r7.library.v1',
          JSON.stringify({
            rockets: next.rockets.slice(rockets.length),
            motors: next.motors.slice(motors.length),
          }),
        )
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
  const samples = import.meta.env.BASE_URL + 'examples/'
  return (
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
      {tab === 'rockets' ? (
        <div className="libraryList">
          {catalog.rockets.map((r, i) => (
            <div className="libraryItem" key={r.id}>
              <button onClick={() => use(r)}>
                <Thumbnail rocket={r} />
                <span>
                  <b>
                    {r.name}
                    {current === r && <Check size={16} />}
                  </b>
                  <small>
                    {Math.round(r.length * 1000)} mm long · Ø {+(r.diameter * 1000).toFixed(1)} mm ·{' '}
                    {Math.round(r.dryMass * 1000)} g dry
                  </small>
                  <small>
                    {r.motor ?? 'Select a motor'} · {r.fins.filter((s) => s.freeform).length} Freeform
                    Fin Sets
                  </small>
                </span>
                <ChevronRight />
              </button>
              {i < rockets.length && (
                <a
                  className="iconBtn"
                  download
                  title={'Download ' + r.name + '.ork'}
                  aria-label={'Download ' + r.name + '.ork'}
                  href={samples + exampleFilename(r)}
                >
                  <Download />
                </a>
              )}
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="libraryList">
            {catalog.motors.map((m) => {
              const { burnTime, totalImpulse } = motorProfile(m)
              return (
                <div className="libraryItem" key={m.id}>
                  <button onClick={() => use(current, m)}>
                    <span>
                      <b>
                        {m.manufacturer} {m.name}
                      </b>
                      <small>
                        Ø {+(m.diameter * 1000).toFixed(1)} mm · {+(m.mass * 1000).toFixed(1)} g ·{' '}
                        {burnTime} s burn · {+totalImpulse.toPrecision(6)} N·s
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                </div>
              )
            })}
          </div>
          <a className="textLink" href={samples + 'motors.eng'} download>
            <Download size={16} />
            Download example motor profiles
          </a>
        </>
      )}
      <p className="note">
        Selecting a model or motor starts a new setup. R7 examples use illustrative thrust curves.
        Imported files are processed in this browser.
      </p>
    </Dialog>
  )
}
