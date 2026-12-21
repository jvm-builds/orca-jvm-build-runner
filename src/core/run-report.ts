// What an agent is told about a run, in words it can pass on. Pure logic.
import { durationOf, failedStep, formatDuration, isFinished, nameOf, outcomeOfCode, whereOf } from './run-status'
import type { RunEntry } from './types'

/** How much of a run's output an agent gets: the end, where Gradle and Maven say what went wrong. */
const MAX_LINES = 60
const MAX_CHARS = 6000

/** How many lines to read: more than what is kept, as the line the plugin typed is dropped. */
export const LINES_READ = 200

const tight = (text: string): string => text.replace(/\s/g, '')

/**
 * How many rows the typed line goes on for, after the last one that names the run's files. `tail` is what follows the
 * run's id on that row.
 */
const restOfTyped = (rows: readonly string[], command: string, tail: string): number => {
  const ran = tight(command)
  let rest = tight(tail)
  for (let i = 0; i <= rows.length; i++) {
    // POSIX ends with the command itself, PowerShell with what saves its exit code (core/hooks.ts).
    const own = rest.slice(0, -1)
    if (rest.endsWith(')') && (ran.endsWith(own) || own.endsWith(ran))) return i
    if (rest.endsWith('}}') && rest.includes('$code')) return i
    if (i === rows.length || rest.length > ran.length + 100) break
    rest += tight(rows[i])
  }
  return 0
}

/**
 * The end of a run's own output. The terminal also holds the line the plugin typed, wrapped over several rows. It
 * names the run's files, so everything up to the last row with the run's id goes, and what is left of the line.
 */
export const outputOf = (lines: readonly string[], { id, command }: Pick<RunEntry, 'id' | 'command'>): string => {
  // The terminal may have cut the id in two at the end of a row.
  const holdsId = (i: number): boolean => lines[i].includes(id) || (i > 0 && !lines[i - 1].includes(id) && `${lines[i - 1]}${lines[i]}`.includes(id))
  let typed = lines.length - 1
  while (typed >= 0 && !holdsId(typed)) typed--
  const tail = typed < 0 ? '' : `${lines[typed - 1] ?? ''}${lines[typed]}`.split(id).pop() ?? ''
  const start = typed < 0 ? 0 : typed + 1 + restOfTyped(lines.slice(typed + 1), command, tail)
  const text = lines.slice(start).map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
  const kept = text.split('\n').slice(-MAX_LINES).join('\n')
  return kept.length > MAX_CHARS ? `…${kept.slice(-MAX_CHARS)}` : kept
}

/** Whether the task itself ended. Its after command can go on: one that starts a server never ends. */
export const isDone = (run: RunEntry): boolean => run.exitCode !== undefined || isFinished(run)

const afterText = (run: RunEntry): string => {
  if (!run.hooks?.after || run.hook !== 'after') return ''
  if (!isFinished(run)) return ` Its after command is still running: ${run.hooks.after}`
  return run.afterCode ? ` Its after command failed (exit code ${run.afterCode}): ${run.hooks.after}` : ''
}

/** How a run ended, or where it is. */
export const reportOf = (run: RunEntry, now: number): string => {
  const name = `"${nameOf(run)}"`
  if (!isDone(run)) {
    const where = whereOf(run)
    return `${name} is still running after ${formatDuration(now - run.startedAt)}${where ? ` (${where})` : ''}.`
  }
  const code = run.exitCode ?? 1
  const took = run.afterAt === undefined ? durationOf(run) : formatDuration(run.afterAt - run.startedAt)
  const outcome = outcomeOfCode(code)
  if (outcome === 'stopped') return `${name} was stopped after ${took}.${afterText(run)}`
  if (run.skipped || (isFinished(run) && run.hook === 'before')) return `${name} did not start: its before command failed (exit code ${code}): ${run.hooks?.before}${afterText(run)}`
  return `${name} ${outcome === 'success' ? `succeeded in ${took}` : `failed${failedStep(run)} (exit code ${code}) after ${took}`}.${afterText(run)}`
}
