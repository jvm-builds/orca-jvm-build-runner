// The Node side of the build tools: runs one in the background, and tells when build files changed. Kept apart
// from the finders, which stay pure and testable.
import { spawn, type ChildProcess } from 'node:child_process'
import { statSync } from 'node:fs'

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
