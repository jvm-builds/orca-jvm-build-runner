// Finds again, after a paint, what had the keyboard's focus: a paint makes every element anew. Free of DOM: main.ts gives
// the data-* attributes of the elements.

/** What a click or a change of state gives another value: the button is still the same. */
const CHANGING = new Set(['on', 'pinned', 'pause', 'since'])

/** A name for an element that carries an action: the action, and what it is for. */
export const focusName = (data: Readonly<Record<string, string | undefined>>): string =>
  JSON.stringify(Object.keys(data).filter((key) => !CHANGING.has(key)).sort().map((key) => [key, data[key]]))

/**
 * The element to focus: the same one, or the row it was in when it is gone, as ▶ is once its task runs. `names`: the one
 * that had the focus, then those around it.
 */
export const findFocus = <T>(names: readonly string[], elements: readonly T[], nameOf: (element: T) => string): T | undefined => {
  const byName = new Map<string, T>()
  for (const one of elements) if (!byName.has(nameOf(one))) byName.set(nameOf(one), one)
  for (const name of names) if (byName.has(name)) return byName.get(name)
  return undefined
}
