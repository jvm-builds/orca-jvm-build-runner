// The Java files of a worktree. Git lists them, as it knows what is not source; without Git, its folders are walked.
import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { languageOf, LANGUAGES } from '../core/languages'

const GIT_MS = 20_000
/** While someone types, the same list is searched. */
const KEEP_MS = 30_000
const MAX_WALKED = 20_000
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

export const createJavaFiles = () => {
  let last: { root: string; at: number; paths: Promise<string[]> } | undefined

  return {
    /** Paths from the worktree's folder, with forward slashes. `fresh`: not those of a moment ago. */
    list: (root: string, fresh = false): Promise<string[]> => {
      if (last?.root === root && !fresh && Date.now() - last.at < KEEP_MS) return last.paths
      last = { root, at: Date.now(), paths: askGit(root).then((paths) => paths ?? walk(root)) }
      return last.paths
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
