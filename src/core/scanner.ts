// Finds package.json files under a workspace root (root + sub-folders up to a depth). Gradle builds: gradle.ts.
import { detectPackageManager, parsePackageManagerField, type FileReader } from './package-manager'
import type { PackageManager, ScriptInfo, ScriptProject } from './types'

export type FsPort = FileReader & { listDirs: (path: string) => string[]; listFiles?: (path: string) => string[] }

export type ScanOptions = { depth: number; fallback: PackageManager }

/** Folders that never hold a project worth listing. Hidden folders are skipped too. */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', 'tmp', 'target'])

type ParsedPackage = { scripts: ScriptInfo[]; declared: PackageManager | null }

export const parsePackageJson = (text: string): ParsedPackage | null => {
  try {
    const json = JSON.parse(text) as { scripts?: unknown; packageManager?: unknown }
    const raw = json.scripts && typeof json.scripts === 'object' ? (json.scripts as Record<string, unknown>) : {}
    const scripts = Object.entries(raw)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([name, command]) => ({ name, command }))
    return { scripts, declared: parsePackageManagerField(json.packageManager) }
  } catch {
    return null
  }
}

const baseName = (path: string): string => path.replace(/\/+$/, '').split('/').pop() || path

const relativeTo = (root: string, path: string): string =>
  path === root ? '.' : path.slice(root.replace(/\/+$/, '').length + 1)

export const scanProjects = (fs: FsPort, rootPath: string, options: ScanOptions): ScriptProject[] => {
  const projects: ScriptProject[] = []

  const visit = (dir: string, level: number): void => {
    const text = fs.readText(`${dir}/package.json`)
    const parsed = text === null ? null : parsePackageJson(text)
    if (parsed && parsed.scripts.length > 0) {
      projects.push({
        name: baseName(dir),
        path: dir,
        relPath: relativeTo(rootPath, dir),
        packageManager: detectPackageManager(fs, dir, rootPath, parsed.declared, options.fallback),
        scripts: parsed.scripts
      })
    }
    if (level >= options.depth) return
    for (const name of fs.listDirs(dir)) {
      if (name.startsWith('.') || SKIP_DIRS.has(name)) continue
      visit(`${dir}/${name}`, level + 1)
    }
  }

  visit(rootPath.replace(/\/+$/, '') || '/', 0)
  // Root first, then by folder.
  const rank = (p: ScriptProject): number => (p.relPath === '.' ? 0 : 1)
  return projects.sort((a, b) => rank(a) - rank(b) || a.relPath.localeCompare(b.relPath))
}
