// How a run ended, and what to say about it. Orca has no "command finished" event for plugins, so the line typed
// into the terminal saves the command's exit code to a small file (core/hooks.ts), which the worker looks for
// (services/exit-files.ts). Nothing is read from the terminal.
import { progressOf, stepsOf } from './command-line'
import { STOPPED_EXIT_CODE } from './hooks'
import type { RunEntry } from './types'

export { STOPPED_EXIT_CODE }

/** What Windows programs end with on Ctrl+C (STATUS_CONTROL_C_EXIT), signed and unsigned. */
const WINDOWS_CTRL_C = [-1073741510, 3221225786]

export type Outcome = 'success' | 'failure' | 'stopped'

export const isFinished = (run: RunEntry): boolean => run.finishedAt !== undefined

export const outcomeOfCode = (code: number): Outcome =>
  code === 0 ? 'success' : code === STOPPED_EXIT_CODE || WINDOWS_CTRL_C.includes(code) ? 'stopped' : 'failure'

/** How a run ended, or null while it runs. */
export const outcomeOf = (run: RunEntry): Outcome | null => (isFinished(run) ? outcomeOfCode(run.exitCode ?? 1) : null)

/** 850 ms -> "1s", 133000 -> "2m 13s", 3720000 -> "1h 2m". */
export const formatDuration = (ms: number): string => {
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** How long a finished run took. */
export const durationOf = (run: RunEntry): string => formatDuration((run.finishedAt ?? run.startedAt) - run.startedAt)

/** A run by its name. A module's tasks name the module too, the way the tool writes it: ":app:test", "test @ shop-app". */
export const nameOf = ({ tool, target, projectName, script, title }: Pick<RunEntry, 'tool' | 'target' | 'projectName' | 'script' | 'title'>): string =>
  title ?? (!target.module ? script : tool === 'gradle' ? `:${target.module}:${script}` : `${script} @ ${projectName}`)

/** Whether the after command ran and failed. */
export const afterFailed = ({ afterCode }: Pick<RunEntry, 'afterCode'>): boolean => afterCode !== undefined && afterCode !== 0

/** The before command failed or was stopped: the task never started. */
const stuckBefore = (run: RunEntry): boolean => isFinished(run) && (run.hook === 'before' || Boolean(run.skipped))

/**
 * Where a run is, or where it ended, when there is more than one thing to say: "before · docker compose up -d db",
 * "1/2 seedDB", "after · docker compose down". Null for a task alone.
 */
export const whereOf = (run: RunEntry): string | null => {
  if (run.hooks && (run.hook === 'before' || stuckBefore(run))) return `before · ${run.hooks.before}`
  if (run.hooks && run.hook === 'after' && !isFinished(run)) return `after · ${run.hooks.after}`
  return progressOf(run)
}

/** Where a failed run ended, when it had several steps: " at step 1 of 2, :orders:seedDB". */
export const failedStep = ({ line, step = 0, tool }: RunEntry): string => {
  const steps = line && tool !== 'shell' ? stepsOf(line) : []
  return steps.length > 1 ? ` at step ${step + 1} of ${steps.length}, ${steps[step]?.join(' ')}` : ''
}

/** What the setting "Notify when a task finishes" allows. */
export type NotifyWhen = 'always' | 'failures' | 'never'

export const isNotifyWhen = (value: unknown): value is NotifyWhen => value === 'always' || value === 'failures' || value === 'never'

/** One of the up to three commands of a run, once it ended. */
type Ended = { which: 'before' | 'task' | 'after'; code: number; ms: number; at: number }

/** What already ended of a run: the before command, the task, the after command. */
const endedOf = (run: RunEntry): Ended[] => {
  const { hooks, startedAt, begunAt, finishedAt, exitCode, afterCode } = run
  const ended: Ended[] = []
  const add = (which: Ended['which'], code: number | undefined, from: number, at: number | undefined): void => {
    if (code !== undefined && at !== undefined) ended.push({ which, code, ms: at - from, at })
  }
  const taskEnd = run.afterAt ?? finishedAt
  const started = !hooks?.before || begunAt !== undefined
  if (hooks?.before) add('before', started ? 0 : exitCode, startedAt, started ? begunAt : taskEnd)
  if (started) add('task', exitCode, begunAt ?? startedAt, taskEnd)
  if (hooks?.after) add('after', afterCode, taskEnd ?? startedAt, finishedAt)
  return ended
}

/** `at`: when what it tells happened. */
export type Notice = { title: string; body: string; at: number }

/**
 * The desktop notifications for what ended between two looks at a run: one each for its before command, the task and
 * its after command. None for what the person stopped, nor for what the setting leaves out. Orca puts the plugin's id
 * before the title, so the title is kept short.
 */
export const noticesOf = (was: RunEntry, now: RunEntry, when: NotifyWhen): Notice[] => {
  const told = new Set(endedOf(was).map(({ which }) => which))
  const place = now.target.module || now.line ? '' : ` · ${now.projectName}`
  return endedOf(now).flatMap(({ which, code, ms, at }) => {
    const outcome = outcomeOfCode(code)
    if (told.has(which) || outcome === 'stopped' || when === 'never' || (outcome === 'success' && when === 'failures')) return []
    const took = formatDuration(ms)
    const hook = which === 'task' ? undefined : now.hooks?.[which]
    const text = outcome === 'success' ? `Finished in ${took}` : `Failed${which === 'task' ? failedStep(now) : ''} (exit code ${code}) after ${took}`
    const skipped = which === 'before' && outcome === 'failure' ? ', the task did not start' : ''
    const title = `${outcome === 'success' ? '✅' : '❌'} ${nameOf(now)}${hook ? ` · ${which}` : ''}`
    return [{ title, body: `${text}${skipped}${hook ? `: ${hook}` : ''}${place}`, at }]
  })
}
