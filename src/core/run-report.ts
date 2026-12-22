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
export const ownOutput = (lines: readonly string[], { id, command }: Pick<RunEntry, 'id' | 'command'>): string => {
  // The terminal may have cut the id in two at the end of a row.
  const holdsId = (i: number): boolean => lines[i].includes(id) || (i > 0 && !lines[i - 1].includes(id) && `${lines[i - 1]}${lines[i]}`.includes(id))
  let typed = lines.length - 1
  while (typed >= 0 && !holdsId(typed)) typed--
  const tail = typed < 0 ? '' : `${lines[typed - 1] ?? ''}${lines[typed]}`.split(id).pop() ?? ''
  const start = typed < 0 ? 0 : typed + 1 + restOfTyped(lines.slice(typed + 1), command, tail)
  return lines.slice(start).map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** The last lines of an output, 60 unless told. */
export const tailOf = (text: string, max = MAX_LINES): string => {
  const kept = text.split('\n').slice(-max).join('\n')
  return kept.length > MAX_CHARS ? `…${kept.slice(-MAX_CHARS)}` : kept
}

/** The end of a run's own output. */
export const outputOf = (lines: readonly string[], run: Pick<RunEntry, 'id' | 'command'>): string => tailOf(ownOutput(lines, run))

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

/**
 * The lines of an output that match a search, with 2 lines around each, numbered: at most 100. A line matches the search
 * as a regular expression, or has all its words; the case does not matter.
 */
export const searchOutput = (text: string, search: string): string => {
  const lines = text.split('\n')
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  let pattern: RegExp | null = null
  try {
    pattern = new RegExp(search, 'i')
  } catch {
    // Words only.
  }
  const matches = (line: string): boolean => !!pattern?.test(line) || (words.length > 0 && words.every((word) => line.toLowerCase().includes(word)))
  const shown = new Set<number>()
  let found = 0
  lines.forEach((line, i) => {
    if (!matches(line)) return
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
