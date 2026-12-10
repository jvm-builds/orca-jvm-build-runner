// Completion for the command editor: finds tasks while the person types, and checks what was typed.
import { isLauncher, isTask, joinSteps, quoteWord, scanWords, stepsOf } from './command-line'
import type { ModuleTasks } from './gradle'

export type Suggestion = { path: string; group?: string; description?: string }

type KnownTask = Suggestion & { module: string; low: string; lowName: string }

/** Every task of a build, by full path (":app:test"; ":test" is the root project's), lower case. */
export type TaskIndex = { tasks: KnownTask[]; byPath: ReadonlyMap<string, KnownTask>; modules: ReadonlyMap<string, number> }

export const indexTasks = (tasks: ModuleTasks): TaskIndex => {
  const all: KnownTask[] = []
  const modules = new Map<string, number>()
  for (const [module, list] of Object.entries(tasks)) {
    for (const { name, group, description } of list) {
      const path = module ? `:${module}:${name}` : `:${name}`
      const lowName = name.toLowerCase()
      all.push({ path, module, low: path.toLowerCase(), lowName, ...(group ? { group } : {}), ...(description ? { description } : {}) })
      modules.set(lowName, (modules.get(lowName) ?? 0) + 1)
    }
  }
  return { tasks: all, byPath: new Map(all.map((task) => [task.low, task])), modules }
}

/** How many tasks are suggested at once. */
export const MAX_SUGGESTIONS = 8

/** 0 for the same text, 1 when `text` starts with `term`, 2 when it contains it, else 3. */
const closeness = (text: string, term: string): number => (text === term ? 0 : text.startsWith(term) ? 1 : text.includes(term) ? 2 : 3)

/** Lower is better, null for no match. The last term is the task's name, those before it say the module. */
const rank = (task: KnownTask, terms: readonly string[], module: string | null): number | null => {
  if (!terms.every((term) => task.low.includes(term))) return null
  const segments = task.module.toLowerCase().split(':')
  const far = terms.slice(0, -1).reduce((sum, term) => sum + Math.min(...segments.map((segment) => closeness(segment, term))), 0)
  return closeness(task.lowName, terms[terms.length - 1]) * 1000 + (module === null || task.module === module ? 0 : 100) + far * 10
}

/** The tasks that match every part of `query`: "ord seed" and ":orders:see" both find ":orders:seedDB". */
const search = (index: TaskIndex, query: string, module: string | null): KnownTask[] => {
  const terms = query.toLowerCase().split(/[\s:]+/).filter(Boolean)
  if (terms.length === 0) return []
  // ":app:" asks for the tasks of app.
  if (query.endsWith(':')) terms.push('')
  return index.tasks
    .map((task) => ({ task, at: rank(task, terms, module) }))
    .filter((found): found is { task: KnownTask; at: number } => found.at !== null)
    .sort((a, b) => a.at - b.at || a.task.path.length - b.task.path.length || (a.task.path < b.task.path ? -1 : 1))
    .map(({ task }) => task)
}

export type Completion = {
  items: Suggestion[]
  /** How many more tasks match. */
  more: number
  /** The part of the line a suggestion replaces. */
  from: number
  to: number
  /** The word at the cursor is a whole task already, or there is none: nothing to pick unasked. */
  done: boolean
}

const answer = (found: readonly KnownTask[], from: number, to: number, done: boolean): Completion => ({
  items: found.slice(0, MAX_SUGGESTIONS).map(({ path, group, description }) => ({ path, ...(group ? { group } : {}), ...(description ? { description } : {}) })),
  more: Math.max(0, found.length - MAX_SUGGESTIONS),
  from,
  to,
  done
})

/**
 * What can go at the cursor. `module` is the one the editor was opened from: its tasks come first.
 * `used` are the paths of the tasks run most, offered before anything is typed.
 */
export const complete = (index: TaskIndex, line: string, cursor: number, module: string | null, used: readonly string[] = []): Completion => {
  const { words } = scanWords(line)
  const at = words.findIndex((word) => word.start < cursor && cursor <= word.end)
  if (at < 0) {
    const often = used.map((path) => index.byPath.get(path.toLowerCase())).filter((task): task is KnownTask => task !== undefined)
    return answer(often.slice(0, MAX_SUGGESTIONS), cursor, cursor, true)
  }
  const here = words[at]
  const stepStart = words.findIndex((word) => word.step === here.step)
  const step = words.slice(stepStart, at + 1).map((word) => word.text)
  const excluding = ['-x', '--exclude-task'].includes(step[step.length - 2])
  if (here.quoted || here.text.startsWith('-') || !(isTask(step, step.length - 1) || excluding)) return answer([], cursor, cursor, true)

  // Words before this one that name no task are part of the search: "ord seed".
  const isPart = (i: number): boolean => {
    const { text, quoted } = words[i]
    const low = text.toLowerCase()
    return !quoted && isTask(step, i - stepStart) && !isLauncher(step, i - stepStart) && !index.byPath.has(low) && !index.modules.has(low)
  }
  let first = at
  while (!excluding && first > stepStart && isPart(first - 1)) first--
  const typed = line.slice(here.start, cursor)
  for (; first <= at; first++) {
    const query = [...words.slice(first, at).map((word) => word.text), typed].join(' ')
    const found = search(index, query, module)
    if (found.length > 0) return answer(found, words[first].start, here.end, index.byPath.has(here.text.toLowerCase()))
  }
  return answer([], cursor, cursor, true)
}

/** The line with a suggestion put in, and where the cursor goes. */
export const insertTask = (line: string, { from, to }: Pick<Completion, 'from' | 'to'>, path: string): { line: string; cursor: number } => {
  const word = quoteWord(path)
  const rest = line.slice(to)
  return { line: `${line.slice(0, from)}${word}${rest.startsWith(' ') ? '' : ' '}${rest}`, cursor: from + word.length + 1 }
}

/**
 * The full path of a typed task, spelled as Gradle does. A bare name is a task of the module the editor was
 * opened from; without one it stays bare, and Gradle runs it in every module that has it.
 */
const fullPath = (index: TaskIndex, text: string, module: string | null): string => {
  const path = text.startsWith(':') ? text : text.includes(':') ? `:${text}` : module ? `:${module}:${text}` : text
  return index.byPath.get(path.toLowerCase())?.path ?? path
}

/** The line as it is saved and run: with full paths. */
export const completeLine = (index: TaskIndex, line: string, module: string | null): string =>
  joinSteps(stepsOf(line).map((step) => step.map((word, i) => (isTask(step, i) ? fullPath(index, word, module) : word))))

/**
 * What to know before running the line. `all` says that the index holds every task, so that a task it does
 * not have may not exist. Nothing is said about the words `typing` covers: they are not done yet.
 */
export const notesOn = (index: TaskIndex, line: string, module: string | null, all: boolean, typing: Pick<Completion, 'from' | 'to'> = { from: -1, to: -1 }): string[] => {
  const { words } = scanWords(line)
  const notes = words.map((word, at) => {
    const step = words.slice(words.findIndex((one) => one.step === word.step), at + 1).map((one) => one.text)
    const i = step.length - 1
    if ((word.start < typing.to && word.end >= typing.from) || !isTask(step, i) || isLauncher(step, i)) return ''
    const path = fullPath(index, word.text, module)
    const count = path.startsWith(':') ? Number(index.byPath.has(path.toLowerCase())) : (index.modules.get(path.toLowerCase()) ?? 0)
    if (count > 1) return `${path} runs in all ${count} modules that have it.`
    return all && count === 0 ? `Gradle did not list ${path}.` : ''
  })
  return [...new Set(notes.filter(Boolean))]
}
