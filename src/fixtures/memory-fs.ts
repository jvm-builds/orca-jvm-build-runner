// For tests: a file tree in memory.
import type { FsPort } from '../core/folders'

/** Path -> file text. Folders are implied by the paths. */
export const memoryFs = (files: Record<string, string>): FsPort => {
  const children = (path: string, dirs: boolean): string[] => {
    const prefix = `${path}/`
    const names = Object.keys(files)
      .filter((file) => file.startsWith(prefix) && file.slice(prefix.length).includes('/') === dirs)
      .map((file) => file.slice(prefix.length).split('/')[0])
    return [...new Set(names)]
  }
  return { readText: (path) => files[path] ?? null, listDirs: (path) => children(path, true), listFiles: (path) => children(path, false) }
}
