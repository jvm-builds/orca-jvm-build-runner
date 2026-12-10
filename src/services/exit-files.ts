// The files runs write their exit code to when they end: one per run, named after the run's id.
import { readFileSync, rmSync, statSync } from 'node:fs'
import { parseExitCode } from '../core/run-status'
import { ensureDir, sweep } from './cache-dir'

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

/** Ids name files, so one read back from storage is checked before it becomes a path. */
export const isRunId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9]{8,40}$/.test(value)

export type ExitFiles = {
  /** A new run's id. Its folder exists when this returns. */
  create: () => string
  path: (id: string) => string
  /** The exit code and when it was written, which is when the run really ended; null while it runs. */
  read: (id: string) => { code: number; at: number } | null
  /** Where a command with several steps saves how many are done, and what it saved so far. */
  stepPath: (id: string) => string
  step: (id: string) => number
  remove: (id: string) => void
}

export const createExitFiles = (cache: string): ExitFiles => {
  const dir = `${cache}/runs`
  // Left by runs whose terminal was closed, or repeated by hand with the up arrow.
  sweep(dir, MAX_AGE_MS)
  const path = (id: string): string => `${dir}/${id}`
  const stepPath = (id: string): string => `${path(id)}.step`
  return {
    create: () => {
      ensureDir(dir)
      return Date.now().toString(36) + crypto.randomUUID().slice(0, 8)
    },
    path,
    read: (id) => {
      try {
        const code = parseExitCode(readFileSync(path(id), 'utf8'))
        return code === null ? null : { code, at: statSync(path(id)).mtimeMs }
      } catch {
        return null
      }
    },
    stepPath,
    step: (id) => {
      try {
        return parseExitCode(readFileSync(stepPath(id), 'utf8')) ?? 0
      } catch {
        // Still in its first step.
        return 0
      }
    },
    remove: (id) => {
      try {
        rmSync(path(id), { force: true })
        rmSync(stepPath(id), { force: true })
      } catch {
        // In use: swept later.
      }
    }
  }
}
