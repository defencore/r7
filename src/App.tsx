import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react'
import {
  ChartNoAxesCombined,
  CircleHelp,
  FolderOpen,
  Monitor,
  Moon,
  Settings,
  SlidersHorizontal,
  Sun,
  Upload,
} from 'lucide-react'
import { availableSetup, balloon, defaults, selectRocket } from './flight/models'
import { angleKey, keyPower, steeringKeys, updateKeys } from './flight/keyboard'
import { readSession, saveSession } from './flight/cache'
import { Recorder } from './flight/recorder'
import { canDeploy } from './physics/recovery'
import { defaultView, restoreView, selectCamera, cameras, type View } from './scene/camera'
import { persistRemoval, readCatalog, type Catalog } from './data/catalog'
import { Library } from './ui/Library'
import { Site } from './ui/Site'
import { Setup } from './ui/Setup'
import { Telemetry } from './ui/Telemetry'
import { Log } from './ui/Log'
import { Help, Settings as SettingsDialog } from './ui/Info'
import { Viewport } from './ui/Viewport'
import type { Config, Motor, Rocket } from './types'

type Panel = 'library' | 'import' | 'log' | 'help' | 'settings' | 'site'
export default function App() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark')
  const themeAction = dark ? 'Switch to light theme' : 'Switch to dark theme'
  useLayoutEffect(() => {
    const root = document.documentElement
    const theme = dark ? 'dark' : 'light'
    root.dataset.theme = theme
    root.style.colorScheme = theme
    const tint = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (tint) tint.content = getComputedStyle(root).getPropertyValue('--page').trim()
  }, [dark])
  function changeTheme(enabled: boolean) {
    setDark(enabled)
    try {
      localStorage.setItem('r7.theme', enabled ? 'dark' : 'light')
    } catch {
      // The toggle still works when the browser disallows local storage.
    }
  }
  const [catalog, saveCatalog] = useState(readCatalog)
  const [session] = useState(() => readSession(catalog))
  const [rec] = useState(() => session?.rec ?? new Recorder(defaults(), [balloon(0)]))
  const [view, setView] = useState<View>(() => restoreView(session?.view))
  const [cached, setCached] = useState(true)
  const pendingViewSave = useRef<number | undefined>(undefined)
  const save = useEffectEvent(() => {
    window.clearTimeout(pendingViewSave.current)
    pendingViewSave.current = undefined
    setCached(saveSession(rec, view, catalog))
  })
  // Orbit and zoom can change every frame. Serialize the flight archive once
  // the camera settles, or immediately on a flight state change or reload.
  useEffect(() => {
    const timer = window.setTimeout(save, 250)
    pendingViewSave.current = timer
    return () => window.clearTimeout(timer)
  }, [view])
  useEffect(() => {
    save()
  }, [
    rec.run,
    rec.run.config,
    rec.rate,
    rec.input.power,
    rec.playing,
    rec.playing ? null : rec.index,
    rec.playing ? null : rec.input.aim,
  ])
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (rec.playing && pendingViewSave.current === undefined) save()
    }, 2500)
    window.addEventListener('pagehide', save)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pagehide', save)
    }
  }, [rec])
  const [expanded, setExpanded] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [panel, setPanel] = useState<Panel | null>(null)
  const [, update] = useReducer((n: number) => n + 1, 0)
  const changeView = (patch: Partial<View>) => setView((v) => ({ ...v, ...patch }))
  const open = (name: Panel) => {
    rec.pause()
    update()
    setPanel(name)
  }
  const close = () => setPanel(null)
  const reset = useCallback(() => {
    rec.reset(availableSetup(rec.run.config, catalog))
    update()
  }, [rec, catalog])
  const toggle = useCallback(() => {
    rec.toggle()
    setDrawer(false)
    update()
  }, [rec])
  const change = useCallback(
    (patch: Partial<Config>) => {
      const config = rec.run.config
      if (patch.azimuth !== undefined) {
        // The stored orbit is relative to launch. Keep the external camera
        // facing the same world bearing as the launcher rotates beneath it.
        const rotation = ((patch.azimuth - config.azimuth) * Math.PI) / 180
        setView((v) => ({ ...v, orbit: v.orbit + rotation }))
      }
      rec.configure(patch)
      update()
    },
    [rec],
  )
  const aim = useCallback(
    (key: string, coarse: boolean) => {
      if (rec.started) return
      const { elevation, azimuth } = rec.run.config
      const step = coarse ? 5 : 1
      if (key === 'ArrowUp' || key === 'ArrowDown') {
        change({ elevation: Math.min(90, Math.max(0, elevation + (key === 'ArrowUp' ? step : -step))) })
      } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const next = azimuth + (key === 'ArrowRight' ? step : -step)
        change({ azimuth: next < 0 ? next + 360 : next > 360 ? next - 360 : next })
      }
    },
    [rec, change],
  )
  function select(rocket: Rocket, motor?: Motor) {
    const current = rec.run.config
    rec.reset(
      motor ? { ...availableSetup(current, catalog), motor } : selectRocket(current, rocket, catalog),
    )
    changeView({ zoom: 1 })
    close()
  }
  function removeImports(next: Catalog) {
    if (!persistRemoval(next, () => saveSession(rec, view, next, false))) return false
    saveCatalog(next)
    if (!rec.started) {
      const setup = availableSetup(rec.run.config, next)
      if (setup !== rec.run.config) rec.reset(setup)
    }
    return true
  }
  const angleMode = !!rec.input.aim
  useEffect(() => {
    const keys = new Set<string>()
    function input(e: KeyboardEvent) {
      if (e.type === 'keyup') {
        if (keys.delete(e.code)) {
          updateKeys(rec, keys)
          update()
        }
        return
      }
      if (panel || e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key === 'Escape') {
        setExpanded(false)
        setDrawer(false)
        return
      }
      const target = e.target
      if (
        target instanceof HTMLElement &&
        target.matches('input[type=number],textarea,[contenteditable]')
      )
        return
      if (
        target instanceof HTMLElement &&
        target.matches('input:not([type=checkbox]),select') &&
        e.code.startsWith('Arrow')
      )
        return
      if (
        e.code === 'Space' &&
        target instanceof HTMLElement &&
        target.matches('input[type=checkbox],button:focus-visible,select,summary')
      )
        return
      if (!rec.started && e.code.startsWith('Arrow')) {
        e.preventDefault()
        aim(e.code, e.shiftKey)
        return
      }
      const power = keyPower(e.code)
      if (!['Space', 'KeyR', 'KeyG', 'KeyM', 'KeyC', ...steeringKeys].includes(e.code) && !power) return
      e.preventDefault()
      if (e.repeat) return
      if (e.code === 'Space') {
        toggle()
        return
      }
      if (e.code === 'KeyR') {
        reset()
        return
      }
      if (e.code === 'KeyC') {
        setView((v) => ({
          ...v,
          ...selectCamera(cameras[(cameras.indexOf(v.camera) + 1) % cameras.length]),
        }))
        return
      }
      if (rec.reviewing || rec.complete) return
      if (rec.playing && !rec.frame.onGuide) {
        if (e.code === 'KeyM' && canDeploy(rec.run.config, rec.frame, 'main')) rec.input.main = true
        if (e.code === 'KeyG' && canDeploy(rec.run.config, rec.frame, 'drogue')) rec.input.drogue = true
      }
      if (rec.run.config.control !== 'manual' || !rec.run.config.finIds.length) return
      if (rec.input.aim) angleKey(rec, e.code)
      else if (power) rec.input.power = power
      else if (steeringKeys.includes(e.code) && (!rec.started || rec.playing)) {
        keys.add(e.code)
        updateKeys(rec, keys)
      }
      update()
    }
    const blur = () => {
      keys.clear()
      rec.release()
      update()
    }
    const hidden = () => {
      if (document.hidden) {
        rec.pause()
        update()
      }
    }
    document.addEventListener('keydown', input)
    document.addEventListener('keyup', input)
    window.addEventListener('blur', blur)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      rec.release()
      document.removeEventListener('keydown', input)
      document.removeEventListener('keyup', input)
      window.removeEventListener('blur', blur)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [rec, rec.run, angleMode, toggle, reset, panel, aim])
  return (
    <div className={'app' + (expanded ? ' expanded' : '') + (drawer ? ' drawer' : '')}>
      <header>
        <div className="brand">
          <img width="32" height="32" alt="" src={import.meta.env.BASE_URL + 'r7.svg'} />
          <strong>R7</strong>
          <span>Rocket Launch Simulator</span>
        </div>
        <nav>
          <button aria-current="page" onClick={() => setDrawer(false)}>
            <Monitor />
            Simulator
          </button>
          <button onClick={() => open('library')}>
            <FolderOpen />
            Library
          </button>
          <button onClick={() => open('log')}>
            <ChartNoAxesCombined />
            Flight log
          </button>
        </nav>
        <div className="utilities">
          <button className="outlined" onClick={() => open('import')} aria-label="Import files">
            <Upload />
            <span>Import</span>
          </button>
          <div className="separator" />
          <button
            className="iconBtn themeSwitch"
            aria-label={themeAction}
            title={themeAction}
            onClick={() => changeTheme(!dark)}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
          <button
            className="iconBtn"
            aria-label="Help"
            title="Simulator guide"
            onClick={() => open('help')}
          >
            <CircleHelp />
          </button>
          <button
            className="iconBtn"
            aria-label="Settings"
            title="Settings"
            onClick={() => open('settings')}
          >
            <Settings />
          </button>
        </div>
      </header>
      {!cached && (
        <div className="cacheWarning">
          Browser storage is unavailable. Export the flight log before closing this tab.
        </div>
      )}
      <div className="workspace">
        {drawer && (
          <button className="scrim" aria-label="Dismiss setup" onClick={() => setDrawer(false)} />
        )}
        <Setup
          site={() => open('site')}
          rec={rec}
          view={view}
          motors={catalog.motors}
          targets={rec.run.targets}
          change={change}
          changeTargets={(ts) => {
            rec.reset(rec.run.config, ts)
            update()
          }}
          library={() => open('library')}
          toggle={toggle}
          reset={reset}
          hide={() => setDrawer(false)}
        />
        <main>
          <Viewport
            aim={aim}
            site={() => open('site')}
            rec={rec}
            reset={reset}
            view={view}
            change={changeView}
            expanded={expanded}
            expand={() => setExpanded((v) => !v)}
            update={update}
          />
          <Telemetry rec={rec} toggle={toggle} reset={reset} update={update} />
          <div className="mobileActions">
            <button className="outlined" onClick={() => setDrawer(true)}>
              <SlidersHorizontal />
              Setup
            </button>
            <button className="launch" onClick={toggle}>
              {!rec.started
                ? 'Launch'
                : rec.playing
                  ? 'Pause'
                  : rec.complete && !rec.reviewing
                    ? 'Replay'
                    : 'Resume'}
            </button>
          </div>
        </main>
      </div>
      {(panel === 'library' || panel === 'import') && (
        <Library
          close={close}
          catalog={catalog}
          save={saveCatalog}
          remove={removeImports}
          use={select}
          current={rec.run.config}
          started={rec.started}
          importMode={panel === 'import'}
        />
      )}
      {panel === 'site' && (
        <Site
          initial={rec.run.config}
          close={close}
          apply={(settings) => {
            change(settings)
            setDrawer(false)
            close()
          }}
        />
      )}
      {panel === 'log' && <Log rec={rec} close={close} update={update} />}
      {panel === 'help' && <Help close={close} />}
      {panel === 'settings' && (
        <SettingsDialog
          close={close}
          dark={dark}
          changeTheme={changeTheme}
          view={view}
          change={changeView}
          reset={() => {
            rec.reset(defaults(), [balloon(0)])
            rec.rate = 1
            rec.input.power = 1
            rec.angleStep = 60
            setView(defaultView)
            update()
            close()
          }}
        />
      )}
    </div>
  )
}
