// The real file system behind FsPort, for the worker (Node). Kept apart so the scanners stay testable.
import { readdirSync, readFileSync } from 'node:fs'
import type { FsPort } from './scanner'

type Folder = { dirs: string[]; files: string[]; names: Set<string> }

const EMPTY: Folder = { dirs: [], files: [], names: new Set() }

const list = (path: string): Folder => {
  try {
    const dirs: string[] = []
    const files: string[] = []
    for (const entry of readdirSync(path, { withFileTypes: true })) (entry.isDirectory() ? dirs : files).push(entry.name)
    return { dirs, files, names: new Set(files) }
  } catch {
    return EMPTY
  }
}

const read = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/**
 * The disk as one scan sees it: each folder is listed once, each file read once, and a file its folder
 * does not list is never opened. Make a new one for every scan.
 */
export const scanFs = (): FsPort => {
  const folders = new Map<string, Folder>()
  const texts = new Map<string, string | null>()
  const folder = (path: string): Folder => {
    let found = folders.get(path)
    if (!found) folders.set(path, (found = list(path)))
    return found
  }
  return {
    readText: (path) => {
      let text = texts.get(path)
      if (text === undefined) {
        const cut = path.lastIndexOf('/')
        // "/package.json" and "C:/package.json": the root keeps its slash.
        const dir = cut <= 0 ? '/' : path.slice(0, cut).endsWith(':') ? path.slice(0, cut + 1) : path.slice(0, cut)
        texts.set(path, (text = folder(dir).names.has(path.slice(cut + 1)) ? read(path) : null))
      }
      return text
    },
    listDirs: (path) => folder(path).dirs,
    listFiles: (path) => folder(path).files
  }
}
