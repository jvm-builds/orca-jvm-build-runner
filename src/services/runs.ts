// The runs started from the panel: which ones go on, which ended and how, whose terminal was closed.
import type { OrcaWorkerApi } from 'orca/worker'
import { isFinished, outcomeOf } from '../core/run-status'
import type { RunEntry } from '../core/types'
import { createCell } from './cell'
import { isRunId, type ExitFiles } from './exit-files'

/** How often exit files are looked for, only while something runs: one small local read per run. */
const CHECK_MS = 1000

/** While something runs, every how many checks Orca is asked which terminals are still open. */
const CHECKS_PER_TERMINAL_LIST = 30

/** Orca may not list a terminal it just opened. */
const NEW_TERMINAL_MS = 5000

/** A workspace whose terminals cannot be listed for this long is gone; a single failure means nothing. */
const WORKSPACE_GONE_MS = 60_000

/** Whether what storage holds is a run: an id to follow it by, and the build to start it in again. */
export const isRun = (raw: unknown): raw is RunEntry => isRunId((raw as RunEntry | null)?.id) && typeof (raw as RunEntry).target?.buildId === 'string'

const parseRuns = (raw: unknown): RunEntry[] => (Array.isArray(raw) ? raw.filter(isRun) : [])

export type RunEvents = {
  /** Runs that just ended, already saved. */
  finished: (runs: RunEntry[]) => void
  /** The list changed outside a request: the panel and the status bar should hear it. */
  changed: () => void
}

export type Runs = ReturnType<typeof createRuns>

export const createRuns = (orca: OrcaWorkerApi, exits: ExitFiles, events: RunEvents) => {
  const cell = createCell<RunEntry[]>(orca, 'runs', parseRuns)
  let timer: ReturnType<typeof setInterval> | undefined
  let checks = 0

  const saveFailed = (error: unknown): void => orca.log(`saving runs failed: ${String(error)}`)

  const failingSince = new Map<string, number>()

  /** Ids of the given runs whose terminal was closed. Whenever Orca cannot tell, a run counts as open. */
  const findClosed = async (runs: readonly RunEntry[]): Promise<Set<string>> => {
    const byWorkspace = new Map<string, RunEntry[]>()
    for (const run of runs) {
      if (Date.now() - run.startedAt < NEW_TERMINAL_MS) continue
      byWorkspace.set(run.workspaceId, [...(byWorkspace.get(run.workspaceId) ?? []), run])
    }
    const closed = new Set<string>()
    await Promise.all(
      [...byWorkspace].map(async ([workspaceId, group]) => {
        try {
          const { terminals, truncated } = await orca.host.call('terminal.list', { workspaceId })
          failingSince.delete(workspaceId)
          if (truncated) return
          const open = new Set(terminals.map((terminal) => terminal.id))
          for (const run of group) if (!open.has(run.terminalId)) closed.add(run.id)
        } catch {
          const since = failingSince.get(workspaceId) ?? Date.now()
          failingSince.set(workspaceId, since)
          if (Date.now() - since < WORKSPACE_GONE_MS) return
          failingSince.delete(workspaceId)
          for (const run of group) closed.add(run.id)
        }
      })
    )
    return closed
  }

  /** Marks the runs whose exit file showed up, and those that came to their next step. */
  const collect = async (): Promise<void> => {
    const ended = new Map<string, RunEntry>()
    const moved = new Map<string, RunEntry>()
    for (const run of await cell.get()) {
      if (isFinished(run)) continue
      const exit = exits.read(run.id)
      const step = run.line ? exits.step(run.id) : 0
      const now = step > (run.step ?? 0) ? { ...run, step } : run
      if (exit) ended.set(run.id, { ...now, exitCode: exit.code, finishedAt: Math.max(run.startedAt, exit.at) })
      else if (now !== run) moved.set(run.id, now)
    }
    if (moved.size > 0) {
      await cell.update((runs) => runs.map((run) => moved.get(run.id) ?? run)).catch(saveFailed)
      if (ended.size === 0) events.changed()
    }
    if (ended.size === 0) return
    // Closing a terminal kills its command, which may save a failure on its way out: that is no news.
    const closed = await findClosed([...ended.values()].filter((run) => outcomeOf(run) === 'failure'))
    await cell.update((runs) => runs.filter((run) => !closed.has(run.id)).map((run) => ended.get(run.id) ?? run)).then(() => [...ended.keys()].forEach(exits.remove), saveFailed)
    // A run stopped or restarted meanwhile is no longer listed: nothing to say about it either.
    const listed = new Set((await cell.get()).map((run) => run.id))
    const told = [...ended.values()].filter((run) => listed.has(run.id))
    if (told.length > 0) events.finished(told)
    events.changed()
  }

  /** Drops the runs whose terminal was closed. */
  const dropClosed = async (): Promise<void> => {
    const closed = await findClosed(await cell.get())
    if (closed.size === 0) return
    await cell.update((runs) => runs.filter((run) => !closed.has(run.id))).catch(saveFailed)
    closed.forEach(exits.remove)
    events.changed()
  }

  // Requests and the timer overlap: they share one pass, so a run is never reported twice.
  let collecting: Promise<void> | undefined
  const collectOnce = (): Promise<void> => (collecting ??= collect().finally(() => (collecting = undefined)))
  let refreshing: Promise<void> | undefined
  // Exit files first: a run that ended just before its terminal was closed did finish.
  const refreshOnce = (): Promise<void> => (refreshing ??= collectOnce().then(dropClosed).finally(() => (refreshing = undefined)))

  const stop = (): void => {
    clearInterval(timer)
    timer = undefined
  }

  const tick = async (): Promise<void> => {
    await (++checks % CHECKS_PER_TERMINAL_LIST === 0 ? refreshOnce() : collectOnce())
    if ((await cell.get()).every(isFinished)) stop()
  }

  const watch = (): void => {
    if (timer !== undefined) return
    timer = setInterval(() => void tick().catch((error) => orca.log(`checking runs failed: ${String(error)}`)), CHECK_MS)
    // Never keeps the worker process (or a test run) alive on its own.
    ;(timer as unknown as { unref?: () => void }).unref?.()
  }

  return {
    list: cell.get,
    find: async (key: string): Promise<RunEntry | undefined> => (await cell.get()).find((run) => run.key === key),
    /** Brings the list up to date with the exit files and the open terminals. */
    refresh: refreshOnce,
    /** Lists a run that just started, in place of an earlier run of the same task, and follows it. */
    add: async (run: RunEntry): Promise<void> => {
      try {
        await cell.update((runs) => [...runs.filter((other) => other.key !== run.key), run])
      } finally {
        // Followed even when saving failed: memory has it.
        watch()
      }
    },
    remove: async (key: string): Promise<void> => {
      await cell.update((runs) => runs.filter((run) => run.key !== key))
    },
    watch,
    close: (): Promise<void> => {
      stop()
      return cell.flush()
    }
  }
}
