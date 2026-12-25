import type { Motor, Rocket } from '../types.ts'
import { motors, rockets } from './examples.ts'

type WithSource<T> = T & { sourceFile?: string; importNumber?: number }
export interface Catalog {
  rockets: WithSource<Rocket>[]
  motors: WithSource<Motor>[]
}
export type CatalogItem = Catalog[keyof Catalog][number]

const key = 'r7.library.v1'
export const examples: Catalog = { rockets, motors }

// Assign numbers once to older imports. Deleting a copy leaves the labels of
// the other copies unchanged, even if all their filenames are identical.
function numbered<T extends { importNumber?: number }>(items: T[], start = 0) {
  return items.map((item, i) => ({ ...item, importNumber: item.importNumber ?? start + i + 1 }))
}

export function appendImports(catalog: Catalog, added: Catalog): Catalog {
  return {
    rockets: [...catalog.rockets, ...numbered(added.rockets, catalog.rockets.at(-1)?.importNumber)],
    motors: [...catalog.motors, ...numbered(added.motors, catalog.motors.at(-1)?.importNumber)],
  }
}

export function readCatalog(): Catalog {
  try {
    const user = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (user) return appendImports(examples, user)
  } catch {
    /* Local storage may be disabled. */
  }
  return examples
}

export function writeCatalog(catalog: Catalog) {
  localStorage.setItem(
    key,
    JSON.stringify({
      rockets: catalog.rockets.slice(rockets.length),
      motors: catalog.motors.slice(motors.length),
    }),
  )
}

// Free the library space before saving any copies required for replay. A full
// browser store should still allow cleanup without dropping older flights.
export function persistRemoval(next: Catalog, saveFlights: () => boolean) {
  try {
    const previous = localStorage.getItem(key)
    writeCatalog(next)
    if (saveFlights()) return true
    if (previous === null) localStorage.removeItem(key)
    else localStorage.setItem(key, previous)
  } catch {
    // The UI keeps the existing catalog and reports the storage error.
  }
  return false
}

// Examples always form the prefix of each list, including in older browser libraries.
export function withoutImports(catalog: Catalog, tab: keyof Catalog, id?: string): Catalog {
  const kept = catalog[tab].filter(
    (item, i) => i < examples[tab].length || (id !== undefined && item.id !== id),
  )
  return { ...catalog, [tab]: kept }
}
