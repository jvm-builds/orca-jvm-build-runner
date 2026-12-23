// What an agent is told about a run, in words it can pass on. Pure logic.
import { durationOf, failedStep, formatDuration, isFinished, nameOf, outcomeOfCode, whereOf } from './run-status'
import { compileErrors, failureReason } from './build-errors'
import { failuresText, type TestResults } from './test-results'
import type { RunEntry } from './types'

/** How much of a run's output an agent gets: the end, where Gradle and Maven say what went wrong. */
const MAX_LINES = 60

/** The end that follows what was found in a failed run. */
export const SHORT_TAIL = 30

/** The end of a run that succeeded: Gradle and Maven say little there that matters. Agents read about 8 lines of it. */
export const SUCCESS_TAIL = 10
const MAX_CHARS = 6000

/** How many lines to read: more than what is kept, as the line the plugin typed is dropped. */
export const LINES_READ = 500

const tight = (text: string): string => text.replace(/\s/g, '')

/** Whether what follows the run's id, without its spaces, is all that is left of the typed line. */
const endsTyped = (rest: string, ran: string): boolean => {
  // PowerShell ends with what saves its exit code (core/hooks.ts), POSIX with the command itself.
  if (rest.endsWith('"$code")}}') || rest.endsWith('"$code$after")}}')) return true
  if (!rest.endsWith(')')) return false
  // The id can be that of the step file, just before the command or its last step.
  const own = rest.slice(0, -1).replace(/^(\.step)?'*&&/, '')
  return own.endsWith(ran) || ran.endsWith(own)
}

/**
 * How many rows the typed line goes on for, after the last one that names the run's files, or null when its end is not
 * found. `tail` is what follows the run's id on that row. The variables of the run options come after the id, so the
 * line can go on for any number of rows.
 */
const restOfTyped = (rows: readonly string[], command: string, tail: string): number | null => {
  const ran = tight(command)
  let rest = tight(tail)
  if (rest && endsTyped(rest, ran)) return 0
  for (let i = 0; i < rows.length; i++) {
    rest += tight(rows[i])
    if (/[)}]\s*$/.test(rows[i]) && rest.length > 1 && endsTyped(rest, ran)) return i + 1
  }
  return null
}

/** A run as its terminal shows it: `command` with its options, `secret` when the typed line holds the values of its run options. */
export type TypedRun = Pick<RunEntry, 'id' | 'command'> & { secret?: boolean }

/** Instead of an output that cannot be told apart from the typed line. */
export const NOT_SHOWN = 'Its output is not shown: it could not be told apart from the line typed in its terminal, which holds the values of its run options.'

/**
 * The end of a run's own output. The terminal also holds the line the plugin typed, wrapped over several rows. It
 * names the run's files, so everything up to the last row with the run's id goes, and what is left of the line. Null
 * when that line holds values and its end is not found: agents must never read them.
 */
export const ownOutput = (lines: readonly string[], { id, command, secret = false }: TypedRun): string | null => {
  // The terminal may have cut the id in two at the end of a row.
  const holdsId = (i: number): boolean => lines[i].includes(id) || (i > 0 && !lines[i - 1].includes(id) && `${lines[i - 1]}${lines[i]}`.includes(id))
  let typed = lines.length - 1
  while (typed >= 0 && !holdsId(typed)) typed--
  const tail = typed < 0 ? '' : `${lines[typed - 1] ?? ''}${lines[typed]}`.split(id).pop() ?? ''
  const rest = typed >= 0 || secret ? restOfTyped(lines.slice(typed + 1), command, tail) : 0
  // Without the id, the line scrolled out of what was read: all of it, or all but its last rows, which were just looked for.
  if (rest === null && secret && typed >= 0) return null
  const start = typed + 1 + (rest ?? 0)
  return lines.slice(start).map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** The last lines of an output, 60 unless told. */
export const tailOf = (text: string, max = MAX_LINES): string => {
  const kept = text.split('\n').slice(-max).join('\n')
  return kept.length > MAX_CHARS ? `…${kept.slice(-MAX_CHARS)}` : kept
}

/** The end of a run's own output. */
export const outputOf = (lines: readonly string[], run: TypedRun): string => tailOf(ownOutput(lines, run) ?? '')

/** What the agent is asked to do with a failure it can fix. */
export const FIX_ASK =
  'Tell the person what failed and why, propose a fix, and change code only once they agree, unless they already asked you to fix it.'

/** What a failed run's tests and output say went wrong: failed tests, compile errors, the tool's reason. Empty when nothing is found. */
export const findingsOf = (output: string, results: TestResults | null): { text: string; fixable: boolean } => {
  const tests = results ? failuresText(results) : ''
  const errors = compileErrors(output)
  const reason = failureReason(output)
  const parts = [tests, errors.length > 0 ? `Compile errors:\n${errors.map((one) => `- ${one}`).join('\n')}` : '', reason ? `What went wrong:\n${reason}` : '']
  return { text: parts.filter(Boolean).join('\n\n'), fixable: tests !== '' || errors.length > 0 }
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

/** How much task_output gives at once. */
const MAX_READ = 100
const AROUND = 2

const numbered = (lines: readonly string[], from: number): string[] => lines.map((line, i) => `${from + i}: ${line}`)

/** Which lines match a regular expression, whatever the case; 'invalid' for what is not one, 'slow' when it takes too long. */
export type PatternSearch = (lines: readonly string[], pattern: string) => readonly boolean[] | 'invalid' | 'slow'

/**
 * The lines of an output that match a search, with 2 lines around each, numbered: at most 100. A line matches the search
 * as a regular expression, or has all its words; the case does not matter. `byPattern`: services/safe-search.ts, as an
 * expression of an agent could keep the worker busy for hours.
 */
export const searchOutput = (text: string, search: string, byPattern: PatternSearch): string => {
  const lines = text.split('\n')
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const matched = byPattern(lines, search)
  if (matched === 'slow') return `The search "${search}" takes too long: give a simpler regular expression, without repeats inside repeats such as (a+)+, or words.`
  const matches = (line: string, i: number): boolean => (matched !== 'invalid' && matched[i]) || (words.length > 0 && words.every((word) => line.toLowerCase().includes(word)))
  const shown = new Set<number>()
  let found = 0
  lines.forEach((line, i) => {
    if (!matches(line, i)) return
    found++
    for (let j = Math.max(0, i - AROUND); j <= Math.min(lines.length - 1, i + AROUND); j++) shown.add(j)
  })
  if (found === 0) return `No line matches "${search}" in its ${lines.length} lines.`
  const parts: string[] = []
  let last = -2
  for (const i of [...shown].sort((a, b) => a - b)) {
    if (parts.length >= MAX_READ) break
    if (i !== last + 1 && parts.length > 0) parts.push('…')
    parts.push(`${i + 1}: ${lines[i]}`)
    last = i
  }
  const cut = shown.size > MAX_READ ? `\n…cut at ${MAX_READ} lines: give a narrower search.` : ''
  return `${found} matching line${found === 1 ? '' : 's'} of ${lines.length}:\n${parts.join('\n')}${cut}`
}

/** Lines `from` (1 is the first, -50 the 50th from the end) on, numbered: 100 at most. */
export const rangeOf = (text: string, from: number, count = MAX_READ): string => {
  const lines = text.split('\n')
  const start = from < 0 ? Math.max(0, lines.length + from) : Math.max(0, from - 1)
  const end = Math.min(lines.length, start + Math.min(MAX_READ, Math.max(1, count)))
  if (start >= lines.length) return `It has ${lines.length} lines.`
  return `Lines ${start + 1} to ${end} of ${lines.length}:\n${numbered(lines.slice(start, end), start + 1).join('\n')}`
}

/** What it asks the agent "Ask an agent to fix" starts. */
export const FIX_WAIT = 'Find why it failed, propose a fix, and wait for my go before you change any code.'

/**
 * The prompt of "Ask an agent to fix": the run by its name, never its command line, which can hold the values of its
 * run options; then what failed, or the end of its output.
 */
export const fixPrompt = (run: RunEntry, output: string, results: TestResults | null): string => {
  const tool = run.tool === 'maven' ? 'Maven' : 'Gradle'
  const findings = findingsOf(output, results).text
  const tail = tailOf(output, SHORT_TAIL)
  const what = findings || (tail ? `End of the output:\n${tail}` : 'Its output could not be read.')
  return `The ${tool} run "${nameOf(run)}" failed (exit code ${run.exitCode ?? 1}), in the build at ${run.target.buildId.slice(run.target.buildId.indexOf(':') + 1)}.\n\n${what}\n\n${FIX_WAIT}`
}
