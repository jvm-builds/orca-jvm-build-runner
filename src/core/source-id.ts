// Which file the Debug view shows. Orca gives a plugin's view the text of a file, but not its path: the view tells the
// worker what is in it, and the worker looks for that file.
import { classOf } from './java-files'
import { bareName } from './languages'

export type SourceId = {
  package: string
  /** The types it declares. A file is named after one of them. */
  types: string[]
  /** Of its text. */
  hash: string
}

const MAX_TYPES = 100
/** A name this common is not worth reading them all. */
const MAX_READ = 50

/** FNV-1a, with the length. Line ends do not count, as Orca may change them. */
const hashOf = (text: string): string => {
  let hash = 0x811c9dc5
  let length = 0
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    if (code === 13 || code === 0xfeff) continue
    hash = Math.imul(hash ^ code, 0x01000193)
    length++
  }
  return `${length}-${(hash >>> 0).toString(16)}`
}

export const sourceId = (text: string): SourceId => {
  const types = [...text.matchAll(/\b(?:class|interface|enum|record)\s+([\p{L}_$][\p{L}\p{N}_$]*)/gu)].map(([, name]) => name!)
  const whole = classOf('X.java', text)
  return { package: whole.slice(0, Math.max(0, whole.length - 2)), types: [...new Set(types)].slice(0, MAX_TYPES), hash: hashOf(text) }
}

/**
 * The file a view shows: the one with the same text, else, as the text can have changes that are not saved, one with the
 * same class. Between copies in several modules, the one that was `opened` last wins.
 */
export const findSource = (
  paths: readonly string[],
  id: SourceId,
  read: (path: string) => string | null,
  opened: string | null
): string | null => {
  const named = paths.filter((path) => id.types.includes(bareName(path)))
  const folder = `${id.package.replace(/\./g, '/')}/`
  const isClose = (path: string): boolean => path === opened || `/${path}`.includes(`/${folder}`)
  // Folders are mostly named after the package: those first.
  named.sort((a, b) => Number(isClose(b)) - Number(isClose(a)))
  const found = named.slice(0, MAX_READ).flatMap((path) => {
    const text = read(path)
    if (text === null) return []
    const bare = bareName(path)
    return classOf(path, text) === (id.package ? `${id.package}.${bare}` : bare) ? [{ path, same: hashOf(text) === id.hash }] : []
  })
  const same = found.filter((one) => one.same)
  const best = same.length ? same : found
  return (best.find(({ path }) => path === opened) ?? best[0])?.path ?? null
}
