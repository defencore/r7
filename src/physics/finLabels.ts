import type { Fins } from '../types.ts'

// Assign names before filtering inactive sets so the live panel, log and
// exported columns always refer to the same set, even on a partial selection.
export function finSetLabels(fins: readonly Fins[]) {
  const sets = fins.filter((fin) => fin.freeform)
  const reserved = new Set<string>()
  const repeated = new Map<string, number>()
  for (const { name } of sets) {
    if (reserved.has(name)) repeated.set(name, 0)
    reserved.add(name)
  }
  const labels = new Map<string, string>()
  for (const { id, name } of sets) {
    let label = name
    let n = repeated.get(name)
    if (n !== undefined) {
      // An imported design can already contain a name such as "Tail fins (1)".
      do label = `${name} (${++n})`
      while (reserved.has(label))
      repeated.set(name, n)
    }
    reserved.add(label)
    labels.set(id, label)
  }
  // Fixed panels also have flow readings in v13. Give them distinct names
  // without renumbering the freeform sets already shown in Guidance.
  for (const { id, name, freeform } of fins) {
    if (freeform) continue
    let label = name
    let n = 0
    while (reserved.has(label)) label = `${name} (${++n})`
    reserved.add(label)
    labels.set(id, label)
  }
  return labels
}
