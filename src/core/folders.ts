// Folders as the build finders see them: the files of a workspace behind a tiny port, and paths with forward slashes.

/** The files of a workspace; node-fs.ts reads the real ones. */
export type FsPort = { readText: (path: string) => string | null; listDirs: (path: string) => string[]; listFiles?: (path: string) => string[] }

/** Folders never walked when looking for builds or modules. Hidden folders are skipped too. */
const SKIP_DIRS = new Set(['build', 'buildSrc', 'gradle', 'node_modules', 'out', 'target', 'bin', 'src', 'dist', 'coverage', 'vendor', 'tmp'])

export const join = (dir: string, name: string): string => (dir.endsWith('/') ? dir + name : `${dir}/${name}`)

export const parentOf = (dir: string): string => {
  const index = dir.replace(/\/+$/, '').lastIndexOf('/')
  return index <= 0 ? dir : dir.slice(0, index)
}

export const baseName = (path: string): string => path.replace(/\/+$/, '').split('/').pop() || path

export const isUnder = (path: string, dir: string): boolean => path === dir || path.startsWith(`${dir}/`)

/** "a/./b/../c" -> "a/c"; what climbs out of a relative path stays in front: "../x". */
export const normalize = (path: string): string => {
  const clean = path.replace(/\\/g, '/')
  const parts: string[] = []
  for (const part of clean.split('/')) {
    if (part === '..' && parts.length > 0 && parts[parts.length - 1] !== '..') parts.pop()
    else if (part !== '' && part !== '.') parts.push(part)
  }
  // "/home", and "//server/share" on Windows.
  return (/^\/*/.exec(clean)?.[0] ?? '') + parts.join('/')
}

export const relativeTo = (root: string, path: string): string => {
  const base = root.replace(/\/+$/, '')
  if (path === base) return '.'
  if (path.startsWith(`${base}/`)) return path.slice(base.length + 1)
  // A module outside the workspace folder: show it as ../x.
  return `../${baseName(path)}`
}

export type Found = { path: string; text: string } | null

/** The first of these files a folder has. */
export const findFile = (fs: FsPort, dir: string, names: readonly string[]): Found => {
  for (const name of names) {
    const path = join(dir, name)
    const text = fs.readText(path)
    if (text !== null) return { path, text }
  }
  return null
}

/** The folders below `dir` that can hold a build or a module, `depth` levels down, with their path from it. */
export const foldersBelow = (fs: FsPort, dir: string, depth: number): { dir: string; rel: string }[] => {
  const found: { dir: string; rel: string }[] = []
  const visit = (current: string, rel: string, level: number): void => {
    if (level > 0) found.push({ dir: current, rel })
    if (level >= depth) return
    for (const name of fs.listDirs(current)) {
      if (!name.startsWith('.') && !SKIP_DIRS.has(name)) visit(join(current, name), rel ? `${rel}/${name}` : name, level + 1)
    }
  }
  visit(dir, '', 0)
  return found
}

/** The folder of the wrapper a build runs with: its own, else the nearest parent's up to the workspace root. */
export const findWrapperDir = (fs: FsPort, dir: string, workspaceRoot: string, names: readonly string[]): string | null => {
  const root = workspaceRoot.replace(/\/+$/, '')
  for (let current = dir; ; current = parentOf(current)) {
    if (findFile(fs, current, names)) return current
    if (!isUnder(current, root) || current === root || parentOf(current) === current) return null
  }
}
