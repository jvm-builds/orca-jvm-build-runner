// A Gradle or Maven command line as the person types it: tasks and options, in steps separated by "&&". Each step
// is a run of its own, started once the one before succeeded. In a single Gradle run the order is not certain:
// with org.gradle.parallel, Gradle may finish the last task typed before it starts the first.
import { TOOLS } from './tools'
import type { RunTool, ShellSyntax, Tool } from './types'

/** Whether a word of a step names a task: not an option, nor an option's value. */
export const isTask = (step: readonly string[], i: number, tool: Tool): boolean => !step[i].startsWith('-') && !(i > 0 && TOOLS[tool].optionsWithValue.has(step[i - 1]))

/** The `script` of a saved command is "@<id>": its name can change, what is pinned and counted cannot. */
export const savedScript = (id: string): string => `@${id}`
export const savedId = (script: string): string | null => (/^@[a-z0-9]{8,40}$/.test(script) ? script.slice(1) : null)

/** A word of the line, without its quotes; `start` and `end` are where it is in the line, quotes included. */
export type Word = { text: string; start: number; end: number; step: number; quoted: boolean }

/** Splits a line like a shell would, with only quotes and "&&" being special. */
export const scanWords = (line: string): { words: Word[]; steps: number; openQuote: boolean } => {
  const words: Word[] = []
  let step = 0
  let quote = ''
  let inWord = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (!quote && line.startsWith('&&', i)) {
      inWord = false
      step++
      i++
      continue
    }
    if (!quote && /\s/.test(ch)) {
      inWord = false
      continue
    }
    if (!inWord) words.push({ text: '', start: i, end: i, step, quoted: false })
    inWord = true
    const word = words[words.length - 1]
    word.end = i + 1
    if (ch === quote) quote = ''
    else if (!quote && (ch === '"' || ch === "'")) {
      quote = ch
      word.quoted = true
    } else word.text += ch
  }
  return { words, steps: step + 1, openQuote: quote !== '' }
}

const LAUNCHER = /^(\.[\\/])?(gradlew?(\.bat)?|mvn[wd]?(\.cmd)?)$/

/** Whether a word is the "./gradlew" or "mvn" of a line copied from somewhere: the plugin adds its own. */
export const isLauncher = (step: readonly string[], i: number): boolean => i === 0 && LAUNCHER.test(step[0])

/** The words of each step, without a "./gradlew" or "mvn" copied with them. */
export const stepsOf = (line: string): string[][] => {
  const { words, steps } = scanWords(line)
  return Array.from({ length: steps }, (_, step) => words.filter((word) => word.step === step).map((word) => word.text)).map((step) =>
    step.length > 0 && isLauncher(step, 0) ? step.slice(1) : step
  )
}

/** Why a line cannot run, or null. */
export const lineError = (line: string): string | null => {
  const { words, openQuote } = scanWords(line)
  const steps = stepsOf(line)
  if (steps.every((step) => step.length === 0)) return 'Write at least one task.'
  if (openQuote) return 'A quote is not closed.'
  if (steps.some((step) => step.length === 0)) return 'Write a task on both sides of &&.'
  if (words.some((word) => !word.quoted && /^[;|&]+$|;$/.test(word.text))) return 'Separate the steps with &&.'
  return null
}

/**
 * A sign in the words of a line that a shell may act on although the word is quoted, or null. A control character is a
 * key press in a terminal. From PowerShell, Windows runs "gradlew.bat" through cmd.exe, which reads these signs again.
 */
export const shellSign = (line: string, shell: ShellSyntax): string | null =>
  (shell === 'powershell' ? /[\p{Cc}&|<>^%"\u2018-\u201f]/u : /\p{Cc}/u).exec(stepsOf(line).flat().join(' '))?.[0] ?? null

/** Writes a word back into a line, quoted when it would not be read as one word otherwise. */
export const quoteWord = (word: string): string => (word !== '' && !/[\s"']|&&/.test(word) ? word : word.includes('"') ? `'${word}'` : `"${word}"`)

export const joinSteps = (steps: readonly (readonly string[])[]): string => steps.map((step) => step.map(quoteWord).join(' ')).join(' && ')

/** Gradle's tasks go by their name without the module, Maven's goals keep their plugin: "seedDB", "flyway:migrate". */
const shortTask = (task: string, tool: Tool): string => (tool === 'gradle' ? task.slice(task.lastIndexOf(':') + 1) : task)

/** The steps by their tasks only: ":orders:seedDB && :orders:clean :orders:war" gives "seedDB" and "clean war". */
const stepNames = (line: string, tool: Tool): string[] =>
  stepsOf(line).map((step) => step.filter((_, i) => isTask(step, i, tool)).map((task) => shortTask(task, tool)).join(' ') || step.join(' '))

/** "seedDB → deployToStaging". A script is shown as it was typed: its "&&" is the shell's. */
export const shortLine = (line: string, tool: RunTool): string => (tool === 'shell' ? line : stepNames(line, tool).join(' → '))

/** Where a command with several steps is, or where it ended: "1/2 seedDB". Null for a single step. */
export const progressOf = ({ line, step = 0, tool }: { line?: string; step?: number; tool: RunTool }): string | null => {
  const names = line && tool !== 'shell' ? stepNames(line, tool) : []
  return names.length > 1 ? `${step + 1}/${names.length} ${names[step] ?? ''}`.trim() : null
}
