// The plugin's own folder in the user's cache directory. Private to the user on every system (unlike a
// shared /tmp), and safe to delete at any time.
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'

const slashes = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '')

/** `ORCA_SCRIPT_RUNNER_DIR` overrides it (the tests use that). */
export const cacheDir = (): string => {
  const { env, platform } = process
  if (env.ORCA_SCRIPT_RUNNER_DIR) return slashes(env.ORCA_SCRIPT_RUNNER_DIR)
  const home = homedir()
  const base =
    platform === 'win32' ? env.LOCALAPPDATA || `${home}/AppData/Local` : platform === 'darwin' ? `${home}/Library/Caches` : env.XDG_CACHE_HOME || `${home}/.cache`
  return `${slashes(base)}/orca-script-runner`
}

export const ensureDir = (dir: string): void => {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
}

/** Deletes the files of `dir` older than `maxAgeMs`. Another Orca may share the folder, so only age counts. */
export const sweep = (dir: string, maxAgeMs: number): void => {
  try {
    for (const { name } of readdirSync(dir, { withFileTypes: true })) {
      const file = `${dir}/${name}`
      if (Date.now() - statSync(file).mtimeMs > maxAgeMs) rmSync(file, { force: true })
    }
  } catch {
    // No folder yet, or a file in use: the next start tries again.
  }
}
