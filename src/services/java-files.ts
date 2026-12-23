// The Java files of a worktree. Git lists them, as it knows what is not source; without Git, its folders are walked.
import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { languageOf, LANGUAGES } from '../core/languages'

const GIT_MS = 20_000
/** While someone types, the same list is searched. An older one still answers, while Git is asked again. */
const KEEP_MS = 30_000
const MAX_WALKED = 20_000
/** Worktrees whose list is kept: apps are debugged from a few at most, and a list can be long. */
const MAX_ROOTS = 4
const PASSED_FOLDERS = new Set(['node_modules', 'build', 'target', 'out', 'bin'])

const askGit = (root: string): Promise<string[] | null> =>
  new Promise((resolve) => {
    const args = ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...LANGUAGES.map(({ ending }) => `*${ending}`)]
    execFile('git', args, { timeout: GIT_MS, windowsHide: true, maxBuffer: 128 * 1024 * 1024 }, (error, stdout) =>
      // A file with a conflict is listed several times.
      resolve(error ? null : [...new Set(String(stdout).split('\0').filter(Boolean))])
    )
  })

const walk = (root: string): string[] => {
  const files: string[] = []
  const folders = ['']
  for (let seen = 0; folders.length && seen < MAX_WALKED; seen++) {
    const folder = folders.pop()!
    try {
      for (const entry of readdirSync(`${root}/${folder}`, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (!entry.name.startsWith('.') && !PASSED_FOLDERS.has(entry.name)) folders.push(`${folder}${entry.name}/`)
        } else if (languageOf(entry.name)) files.push(folder + entry.name)
      }
    } catch {
      // A folder that cannot be read has nothing to show.
    }
  }
  return files
}

export type JavaFiles = ReturnType<typeof createJavaFiles>

export const createJavaFiles = (now: () => number = Date.now, filesIn: (root: string) => Promise<string[]> = async (root) => (await askGit(root)) ?? walk(root)) => {
  const lists = new Map<string, { at: number; paths: Promise<string[]> }>()

  const ask = (root: string): Promise<string[]> => {
    const asked = { at: now(), paths: filesIn(root) }
    const before = lists.get(root)
    const keep = (one: { at: number; paths: Promise<string[]> }): void => {
      lists.delete(root)
      lists.set(root, one)
      if (lists.size > MAX_ROOTS) lists.delete(lists.keys().next().value!)
    }
    // The old list answers until the new one is there, and nobody asks Git twice meanwhile.
    keep(before ? { at: asked.at, paths: before.paths } : asked)
    if (before) {
      const waiting = lists.get(root)
      void asked.paths.then(() => {
        // Not over a newer one.
        if (lists.get(root) === waiting) keep(asked)
      })
    }
    return asked.paths
  }

  return {
    /** Paths from the worktree's folder, with forward slashes. `fresh`: as Git has them now, which takes a moment. */
    list: (root: string, fresh = false): Promise<string[]> => {
      const known = lists.get(root)
      if (!known || fresh) return ask(root)
      if (now() - known.at >= KEEP_MS) void ask(root)
      return known.paths
    },
    /** Null when it is gone. */
    read: (root: string, path: string): string | null => {
      try {
        return readFileSync(`${root}/${path}`, 'utf8')
      } catch {
        return null
      }
    }
  }
}
