// Read direct children only. Descendant lookups would mix an assembly's mass,
// dimensions and positioning with those of the parts mounted inside it.
export function child(element: Element, name: string) {
  for (const node of element.children) {
    if (node.localName === name) return node
  }
}

export function value(element: Element, name: string) {
  return child(element, name)?.textContent?.trim() || ''
}

export function num(element: Element, name: string, fallback = 0) {
  const raw = value(element, name).replace(/^auto\s*/, '')
  if (!raw || raw === 'filled') return fallback
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function density(element: Element, fallback: number, tag = 'material') {
  const material = child(element, tag)
  const raw = material?.getAttribute('density')
  if (!raw) return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

export function color(element: Element) {
  const appearance = child(element, 'appearance')
  const tag = (appearance && child(appearance, 'paint')) || child(element, 'color')
  if (!tag) return undefined
  const rgb = ['red', 'green', 'blue'].map((component) => Number(tag.getAttribute(component)))
  if (!rgb.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return undefined
  return '#' + rgb.map((n) => n.toString(16).padStart(2, '0')).join('')
}

export function subcomponents(element: Element) {
  return [...(child(element, 'subcomponents')?.children ?? [])]
}

export function mountOffset(
  element: Element,
  length: number,
  parentOffset: number,
  parentLength: number,
  fallback: number,
) {
  const offset = child(element, 'axialoffset') || child(element, 'position')
  if (!offset) return fallback
  const method = offset.getAttribute('method') || offset.getAttribute('type')
  const delta = num(element, offset.localName)
  switch (method) {
    case 'absolute':
      return delta
    case 'bottom':
      return parentOffset + parentLength - length + delta
    case 'middle':
      return parentOffset + (parentLength - length) / 2 + delta
    case 'after':
      return fallback + delta
    default:
      return parentOffset + delta
  }
}
