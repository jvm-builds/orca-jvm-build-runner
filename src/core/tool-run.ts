// The Node side of the build tools: runs one in the background, and tells when build files changed. Kept apart
// from the finders, which stay pure and testable.
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'

export const isWindows = (): boolean => process.platform === 'win32'

export const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** A short hash of the files' paths and modification times: it changes when any of them changes. */
export const fingerprint = (files: readonly string[]): string => {
  let hash = 5381
  const text = files
    .map((file) => {
      try {
        return `${file}@${statSync(file).mtimeMs}`
      } catch {
        return `${file}@-`
      }
    })
    .join('|')
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  return `${files.length}:${(hash >>> 0).toString(36)}`
}

/** A hash of the files' paths and contents. */
const contentHash = (files: readonly string[]): string => {
  const contents = files.map((file) => {
    try {
      return [file, readFileSync(file, 'utf8')]
    } catch {
      return [file, null]
    }
  })
  return createHash('sha256').update(JSON.stringify(contents)).digest('hex').slice(0, 32)
}

/** Build files as they were at one time. Lists saved before 0.4.0 have no `content`. */
export type FileStamp = { fingerprint: string; content?: string }

export const stampOf = (files: readonly string[]): FileStamp => ({ fingerprint: fingerprint(files), content: contentHash(files) })

/** Whether the files are still those of the stamp. `byContent`: a new modification time alone is no change. */
export const isSame = (stamp: FileStamp, files: readonly string[], byContent: boolean): boolean =>
  stamp.fingerprint === fingerprint(files) || (byContent && stamp.content !== undefined && stamp.content === contentHash(files))

/** How long (ms) until none of the files changed for `quietMs`; 0 when that is so already. */
export const quietIn = (files: readonly string[], quietMs: number, now: number): number => {
  let wait = 0
  for (const file of files) {
    try {
      const age = now - statSync(file).mtimeMs
      // A time in the future does not say when the file was written.
      if (age >= 0) wait = Math.max(wait, quietMs - age)
    } catch {
      // Gone: nothing to wait for.
    }
  }
  return Math.ceil(wait)
}

export type ToolRun = { ok: boolean; stdout: string; message: string }

const tail = (text: string, lines: number): string => text.trimEnd().split(/\r?\n/).slice(-lines).join('\n')

/** Ends a process that still runs; on Windows with all it started, which would go on otherwise. */
export const stop = (child: ChildProcess, signal: 'SIGTERM' | 'SIGKILL'): void => {
  if (!isWindows()) child.kill(signal)
  // Once it ended, its id may be that of another process.
  else if (child.pid && child.exitCode === null) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
}

/**
 * Runs `command` through the shell in `cwd`, with these variables, and collects its output. Stops it (and its child
 * processes) after `timeoutMs`. Never rejects: a failure is `ok: false` with a message.
 */
export const runTool = (label: string, command: string, cwd: string, env: Record<string, string | undefined>, timeoutMs: number): Promise<ToolRun> =>
  new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let child: ChildProcess
    try {
      child = spawn(command, { cwd, shell: true, windowsHide: true, env: { ...env, TERM: 'dumb' } })
    } catch (error) {
      resolve({ ok: false, stdout: '', message: `Could not start ${label}: ${String(error)}` })
      return
    }
    const timer = setTimeout(() => {
      timedOut = true
      stop(child, 'SIGTERM')
    }, timeoutMs)
    // An accented letter can be cut in two by the end of a chunk.
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk) => (stdout += String(chunk)))
    child.stderr?.on('data', (chunk) => (stderr += String(chunk)))
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ ok: false, stdout, message: `Could not start ${label}: ${error.message}` })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const limit = timeoutMs >= 60000 ? `${Math.round(timeoutMs / 60000)} minutes` : `${Math.round(timeoutMs / 1000)} seconds`
      if (timedOut) resolve({ ok: false, stdout, message: `${label} did not answer within ${limit} and was stopped.\n${tail(stderr || stdout, 15)}` })
      else if (code === 0) resolve({ ok: true, stdout, message: '' })
      else resolve({ ok: false, stdout, message: `${label} failed (exit code ${code}).\n${tail(stderr || stdout, 15)}` })
    })
  })
