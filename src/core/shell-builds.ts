// Finds the Gradle and Maven calls in a command an agent is about to run in its shell, so that the plugin can give the
// line to run through it instead. Pure logic. Only plain commands count: anything the shell does more, such as
// variables set before the command, loops or other programs, is left to the shell.
import type { Tool } from './types'

/** One call: the folder it runs in (a `cd` before it, or where the wrapper is), and the tasks with their options. */
export type BuildCall = { tool: Tool; dir: string | null; args: string[] }

/** The calls of a command, and whether their output went through a pipe or into a file. */
export type BuildCalls = { calls: BuildCall[]; piped: boolean }

const PROGRAMS: Record<string, Tool> = { gradlew: 'gradle', gradle: 'gradle', mvnw: 'maven', mvn: 'maven' }

/** What may read the output of a build: what grep, tail and the like did is what task_output does. */
const FILTERS = new Set(['grep', 'egrep', 'tail', 'head', 'sed', 'awk', 'tee', 'cat', 'less', 'more', 'wc', 'sort', 'uniq', 'cut', 'tr', 'Select-String', 'Select-Object', 'Out-String', 'Out-File'])

/** Options that name another build file or folder: the plugin would not run the same build. */
const ELSEWHERE = /^(-p|--project-dir|-b|--build-file|-c|--settings-file|-f|--file|-s|--settings)$/

/** Words of one simple command, with quotes taken off. Null when it holds what only a shell reads: $, backticks, globs out of quotes are fine. */
const wordsOf = (text: string): string[] | null => {
  const words: string[] = []
  let word = ''
  let quote: string | null = null
  let started = false
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null
      // Double quotes still expand variables and commands.
      else if (quote === '"' && (ch === '$' || ch === '`')) return null
      else word += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      started = true
    } else if (/\s/.test(ch)) {
      if (started) words.push(word)
      word = ''
      started = false
    } else if (ch === '$' || ch === '`' || ch === '(' || ch === ')' || ch === '{' || ch === '}') return null
    else {
      word += ch
      started = true
    }
  }
  if (quote) return null
  if (started) words.push(word)
  return words
}

/** Splits on `&&`, `;`, `||` and new lines, out of quotes. Each part is split again on `|`. */
const split = (command: string): string[][] => {
  const parts: string[][] = [[]]
  let current = ''
  let quote: string | null = null
  const push = (): void => {
    parts[parts.length - 1].push(current)
    current = ''
  }
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    const next = command[i + 1]
    if (quote) {
      if (ch === quote) quote = null
      current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
    } else if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      push()
      parts.push([])
      i++
    } else if (ch === ';' || ch === '\n') {
      push()
      parts.push([])
    } else if (ch === '|') push()
    else current += ch
  }
  push()
  return parts.map((part) => part.map((one) => one.trim())).filter((part) => part.some(Boolean))
}

const programOf = (word: string): { tool: Tool; dir: string | null } | null => {
  const path = word.replace(/\\/g, '/')
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.(bat|cmd)$/i, '')
  const tool = PROGRAMS[name]
  if (!tool) return null
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : null
  return { tool, dir: dir === '.' || dir === '' ? null : dir }
}

/** Takes off what only redirects the output: `2>&1`, `> file`, `2>/dev/null`. True when there was some. */
const unredirect = (words: string[]): { words: string[]; redirected: boolean } => {
  const kept: string[] = []
  let redirected = false
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    if (/^\d?>&\d$/.test(word)) redirected = true
    else if (/^(\d?>>?|&>)$/.test(word)) {
      redirected = true
      i++
    } else if (/^(\d?>>?|&>)\S+$/.test(word)) redirected = true
    else kept.push(word)
  }
  return { words: kept, redirected }
}

/**
 * The Gradle and Maven calls of a shell command, when it holds only those, `cd` and programs that read their output.
 * Null otherwise: then the shell has something to do that the plugin does not.
 */
export const buildCallsOf = (command: string): BuildCalls | null => {
  const calls: BuildCall[] = []
  let piped = false
  let dir: string | null = null
  for (const [first, ...after] of split(command)) {
    const words = wordsOf(first)
    if (!words || words.length === 0) return null
    const { words: plain, redirected } = unredirect(words)
    const [program, ...args] = plain[0] === 'timeout' && /^\d+[smh]?$/.test(plain[1] ?? '') ? plain.slice(2) : plain
    if (program === 'cd' || program === 'Set-Location') {
      const to = args.filter((arg) => arg !== '-LiteralPath' && arg !== '-Path')
      if (to.length !== 1 || after.length > 0) return null
      dir = to[0]
      continue
    }
    const found = program === undefined ? null : programOf(program)
    // Another program: the shell has more to do than the plugin can.
    if (!found || args.some((arg) => ELSEWHERE.test(arg) || arg.startsWith('-Dmaven.repo.local'))) return null
    for (const tail of after) {
      const reader = wordsOf(tail)
      if (!reader || !FILTERS.has(reader[0] ?? '')) return null
    }
    piped ||= redirected || after.length > 0
    calls.push({ tool: found.tool, dir: found.dir ?? dir, args })
  }
  return calls.length > 0 ? { calls, piped } : null
}
