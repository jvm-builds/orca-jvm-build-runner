// The runs started from the panel: which ones go on, which ended and how, whose terminal was closed.
import type { OrcaWorkerApi } from 'orca/worker'
import { scriptKey } from '../core/runner-state'
import type { Progress } from '../core/hooks'
import { afterFailed, isFinished } from '../core/run-status'
import { hasTests, type TestCounts } from '../core/test-results'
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

/** The run where its step file says it is; the same run when that says nothing new. */
const moveOn = (run: RunEntry, progress: (Progress & { at: number }) | null): RunEntry => {
  if (!progress) return run
  const step = Math.max(run.step ?? 0, progress.step)
  const hook = progress.hook ?? undefined
  const begins = Boolean(run.hooks && progress.begun && run.begunAt === undefined)
  if (step === (run.step ?? 0) && hook === run.hook && progress.skipped === Boolean(run.skipped) && !begins) return run
  const { hook: _hook, skipped: _skipped, ...rest } = run
  const at = Math.max(run.startedAt, progress.at)
  return {
    ...rest,
    step,
    ...(hook ? { hook } : {}),
    ...(progress.skipped ? { skipped: true } : {}),
    ...(begins ? { begunAt: run.hooks?.before ? at : run.startedAt } : {}),
    ...(progress.code === undefined ? {} : { exitCode: progress.code, afterAt: run.afterAt ?? at })
  }
}

export type RunEvents = {
  /** Runs that just ended, already saved. */
  finished: (runs: RunEntry[]) => void
  /** Runs that came to their next step or ended, already saved: as they were, and as they are. */
  moved: (runs: { was: RunEntry; now: RunEntry }[]) => void
  /** The list changed outside a request: the panel and the status bar should hear it. */
  changed: () => void
}

export type Runs = ReturnType<typeof createRuns>

/** `testsOf` counts the tests a run that just ended ran: services/test-reports.ts. */
export const createRuns = (orca: OrcaWorkerApi, exits: ExitFiles, events: RunEvents, testsOf: (run: RunEntry) => TestCounts | null = () => null) => {
  const cell = createCell<RunEntry[]>(orca, 'runs', parseRuns)
  let timer: ReturnType<typeof setInterval> | undefined
  let checks = 0

  const saveFailed = (error: unknown): void => orca.log(`saving runs failed: ${String(error)}`)

  const failingSince = new Map<string, number>()

  /** Ids of the given runs whose terminal was closed. Whenever Orca cannot tell, a run counts as open. */
  const findClosed = async (runs: readonly RunEntry[]): Promise<Set<string>> => {
    const byWorkspace = new Map<string, RunEntry[]>()
    for (const run of runs) {
      if (Date.now() - run.startedAt < NEW_TERMINAL_MS || run.closed) continue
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

  const countTests = (run: RunEntry): TestCounts | null => {
    try {
      const counts = testsOf(run)
      return hasTests(counts ?? undefined) ? counts : null
    } catch (error) {
      orca.log(`counting the tests of a run failed: ${String(error)}`)
      return null
    }
  }

  /** Marks the runs whose exit file showed up, and those that came to their next step. */
  const collect = async (): Promise<void> => {
    const ended = new Map<string, RunEntry>()
    const moved = new Map<string, RunEntry>()
    const before = new Map<string, RunEntry>()
    for (const run of await cell.get()) {
      if (isFinished(run)) continue
      before.set(run.id, run)
      const exit = exits.read(run.id)
      const now = moveOn(run, run.line || run.hooks ? exits.progress(run.id) : null)
      if (exit) {
        const done: RunEntry = { ...now, exitCode: exit.code, ...(exit.after === undefined ? {} : { afterCode: exit.after }), finishedAt: Math.max(run.startedAt, exit.at) }
        const tests = countTests(done)
        ended.set(run.id, tests ? { ...done, tests } : done)
      }
      else if (now !== run) moved.set(run.id, now)
    }
    if (moved.size + ended.size === 0) return
    if (moved.size > 0) await cell.update((runs) => runs.map((run) => moved.get(run.id) ?? run)).catch(saveFailed)
    // Closing a terminal kills its command, which may save a failure, or run its after command, on its way out: no news.
    const closed = await findClosed([...ended.values(), ...moved.values()].filter((run) => (run.exitCode ?? 0) !== 0 || afterFailed(run)))
    if (ended.size > 0) await cell.update((runs) => runs.filter((run) => !closed.has(run.id)).map((run) => ended.get(run.id) ?? run)).then(() => [...ended.keys()].forEach(exits.remove), saveFailed)
    // A run stopped or restarted meanwhile is no longer listed: nothing to say about it either.
    const listed = new Set((await cell.get()).map((run) => run.id))
    const told = [...ended.values()].filter((run) => listed.has(run.id))
    if (told.length > 0) events.finished(told)
    const steps = [...moved.values(), ...ended.values()].filter((run) => listed.has(run.id) && !closed.has(run.id))
    if (steps.length > 0) events.moved(steps.map((now) => ({ was: before.get(now.id) ?? now, now })))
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
    /** The same with the exit files alone: Orca is not asked for its terminals. */
    check: collectOnce,
    /** Lists a run that just started, in place of an earlier run of the same task, and follows it. */
    add: async (run: RunEntry): Promise<void> => {
      try {
        await cell.update((runs) => [...runs.filter((other) => other.key !== run.key), run])
      } finally {
        // Followed even when saving failed: memory has it.
        watch()
      }
    },
    /** A run of a typed line, now of the saved command it became: its row is that command's. */
    becomes: async (id: string, script: string): Promise<void> => {
      await cell.update((runs) => {
        const run = runs.find((one) => one.id === id)
        if (!run) return runs
        const key = scriptKey(run.projectPath, script)
        return runs.filter((one) => one.key !== key).map((one) => (one.id === id ? { ...one, script, key } : one))
      })
    },
    /** Marks a run whose terminal the plugin is about to close: it stays listed. */
    markClosed: async (id: string): Promise<void> => {
      await cell.update((runs) => runs.map((run) => (run.id === id ? { ...run, closed: true as const } : run)))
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
