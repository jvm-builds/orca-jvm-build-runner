// From what a person types, `OrderService:42`, to a class of the app, and from a line of its stack back to a file.

/** A class or a file name, then a line: `OrderService:42`, `com.example.OrderService:42`, `src/…/OrderService.java:42`. */
export const parsePlace = (text: string): { name: string; line: number } | null => {
  const found = /^(.+?)(?:\.java)?:(\d{1,6})$/.exec(text.trim())
  const line = Number(found?.[2])
  return found && line > 0 ? { name: found[1]!.trim().replace(/\\/g, '/'), line } : null
}

/** The files a name can mean. `paths` end with `.java` and have forward slashes. */
export const filesNamed = (paths: readonly string[], name: string): string[] => {
  const end = `${name.replace(/\./g, '/')}.java`
  return paths.filter((path) => path === end || path.endsWith(`/${end}`))
}

/** The class of a file. Its package comes from its text, as folders can be named in any way. */
export const classOf = (path: string, text: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.java$/, '')
  // Comments come first in many files, and can hold the word.
  const code = text.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')
  const found = /^\s*(?:@[\w.]+(?:\([^)]*\))?\s*)*package\s+([\w.\s]+?)\s*;/.exec(code)
  return found ? `${found[1]!.replace(/\s/g, '')}.${name}` : name
}

/**
 * The files a line of the stack can be in, by its class and the name of its source file. More than one when modules
 * have the same class. None for a library.
 */
export const filesOfFrame = (paths: readonly string[], type: string, file: string | null): string[] => {
  if (!file?.endsWith('.java')) return []
  const cut = type.lastIndexOf('.')
  const end = cut < 0 ? file : `${type.slice(0, cut).replace(/\./g, '/')}/${file}`
  return paths.filter((path) => path === end || path.endsWith(`/${end}`))
}

/**
 * Whether the app runs other code than this file, such as that of another branch: the file has the method, but not
 * every variable the compiler found there. A method that is not in the file says nothing: tools such as Lombok write some.
 */
export const isOtherCode = (text: string, method: string, variables: readonly string[]): boolean => {
  const words = new Set(text.match(/[\p{L}_$][\p{L}\p{N}_$]*/gu))
  return words.has(method) && variables.some((name) => name !== 'this' && !name.includes('$') && !words.has(name))
}

const MAX_OFFERED = 8

/** The files whose name starts with what is typed so far, then those that hold it, the shortest names first. */
export const offerFiles = (paths: readonly string[], typed: string): string[] => {
  const text = typed.trim().replace(/:\d*$/, '').replace(/\.java$/, '').toLowerCase()
  if (!text) return []
  const found = paths
    .map((path) => ({ path, name: path.slice(path.lastIndexOf('/') + 1, -'.java'.length) }))
    .map((one) => ({ ...one, at: one.name.toLowerCase().indexOf(text.slice(Math.max(text.lastIndexOf('/'), text.lastIndexOf('.')) + 1)) }))
    .filter(({ path, at }) => at >= 0 && (!/[/.]/.test(text) || path.toLowerCase().includes(text.replace(/\./g, '/'))))
  found.sort((a, b) => Number(a.at > 0) - Number(b.at > 0) || a.name.length - b.name.length || (a.path < b.path ? -1 : 1))
  return found.slice(0, MAX_OFFERED).map(({ path }) => path)
}
