// Completion for the command editor: finds tasks while the person types, and checks what was typed.
import { placeText, type MavenBuild, type ModuleTasks } from './build'
import { isLauncher, isTask, joinSteps, quoteWord, scanWords, stepsOf, type Word } from './command-line'
import { PHASES } from './maven-words'
import type { Tool } from './types'

export type Suggestion = { path: string; group?: string; description?: string }

/** `module` has the task; when several do, it is the one the editor was opened from. */
type KnownTask = Suggestion & { module: string; low: string; lowName: string }

export type TaskIndex = {
  tool: Tool
  tasks: KnownTask[]
  /** By full path, lower case: Gradle's ":app:test" (":test" is the root project's), Maven's "flyway:info". */
  byPath: ReadonlyMap<string, KnownTask>
  /** Gradle: how many modules have a task of this name. */
  modules: ReadonlyMap<string, number>
  /** Maven: what its options can name. */
  values: { modules: Suggestion[]; profiles: Suggestion[] }
}

const toKnown = (path: string, lowName: string, module: string, { group, description }: { group: string; description: string }): KnownTask => ({
  path, module, low: path.toLowerCase(), lowName: lowName.toLowerCase(), ...(group ? { group } : {}), ...(description ? { description } : {})
})

const byPathOf = (tasks: readonly KnownTask[]): TaskIndex['byPath'] => new Map(tasks.map((task) => [task.low, task]))

/** Every task of a Gradle build. */
export const indexTasks = (tasks: ModuleTasks): TaskIndex => {
  const all: KnownTask[] = []
  const modules = new Map<string, number>()
  for (const [module, list] of Object.entries(tasks)) {
    for (const task of list) {
      const known = toKnown(module ? `:${module}:${task.name}` : `:${task.name}`, task.name, module, task)
      all.push(known)
      modules.set(known.lowName, (modules.get(known.lowName) ?? 0) + 1)
    }
  }
  return { tool: 'gradle', tasks: all, byPath: byPathOf(all), modules, values: { modules: [], profiles: [] } }
}

/** Maven's phases, and the goals of a build. `module` is the one the editor was opened from. */
export const indexMaven = (build: MavenBuild, module: string | null): TaskIndex => {
  const goals = [...build.goals.values()].map(({ task, paths }) => {
    const having = build.modules.filter((one) => paths.has(one.path))
    const group = build.modules.length > 0 ? placeText({ modules: having.length, ...(having.length === 1 ? { module: having[0].name } : {}) }) : ''
    const at = module !== null && paths.has(module) ? module : (having[0]?.path ?? '')
    return toKnown(task.name, task.name.slice(task.name.indexOf(':') + 1), at, { group, description: task.description })
  })
  const tasks = [...PHASES.map(({ name, description }) => toKnown(name, name, module ?? '', { group: 'phase', description })), ...goals]
  const values = { modules: build.modules.map(({ path, name }) => ({ path, group: name })), profiles: build.profiles.map((path) => ({ path, group: 'profile' })) }
  return { tool: 'maven', tasks, byPath: byPathOf(tasks), modules: new Map(), values }
}

/** How many tasks are suggested at once. */
export const MAX_SUGGESTIONS = 8

/** 0 for the same text, 1 when `text` starts with `term`, 2 when it contains it, else 3. */
const closeness = (text: string, term: string): number => (text === term ? 0 : text.startsWith(term) ? 1 : text.includes(term) ? 2 : 3)

/** Lower is better, null for no match. The last term is the task's name, those before it say the module or the plugin. */
const rank = (task: KnownTask, terms: readonly string[], module: string | null): number | null => {
  if (!terms.every((term) => task.low.includes(term))) return null
  const segments = task.low.split(':').slice(0, -1)
  const far = terms.slice(0, -1).reduce((sum, term) => sum + Math.min(3, ...segments.map((segment) => closeness(segment, term))), 0)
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

const answer = (found: readonly Suggestion[], from: number, to: number, done: boolean): Completion => ({
  items: found.slice(0, MAX_SUGGESTIONS).map(({ path, group, description }) => ({ path, ...(group ? { group } : {}), ...(description ? { description } : {}) })),
  more: Math.max(0, found.length - MAX_SUGGESTIONS),
  from,
  to,
  done
})

/** Maven's options whose value names modules or profiles: several of them go with commas in between. */
const NAMING: Record<string, keyof TaskIndex['values']> = {
  '-pl': 'modules', '--projects': 'modules', '-rf': 'modules', '--resume-from': 'modules', '-P': 'profiles', '--activate-profiles': 'profiles'
}

/** What can go at the cursor when it is on the value of such an option, else null. `at` is the word there, or -1. */
const completeValue = (index: TaskIndex, line: string, cursor: number, words: readonly Word[], at: number): Completion | null => {
  if (index.tool !== 'maven') return null
  const here = at < 0 ? undefined : words[at]
  const attached = here !== undefined && /^-P./.test(here.text)
  const before = here ? words[at - 1] : words.filter((word) => word.end < cursor).pop()
  // After "&&" a new step starts.
  const follows = before !== undefined && !line.slice(before.end, here?.start ?? cursor).includes('&')
  const option = attached ? '-P' : follows ? before.text : ''
  if (!Object.hasOwn(NAMING, option) || here?.quoted) return null

  const typed = here ? line.slice(here.start + (attached ? 2 : 0), cursor) : ''
  // "!app" leaves a module out, and ":shop-app" is how Maven writes one by its name.
  const last = typed.slice(typed.lastIndexOf(',') + 1).replace(/^[!+?-]+/, '')
  const term = last.replace(/^:/, '').toLowerCase()
  const closest = ({ path, group = '' }: Suggestion): number =>
    Math.min(...[path, path.slice(path.lastIndexOf('/') + 1), group].map((text) => closeness(text.toLowerCase(), term)))
  const values = index.values[NAMING[option]]
  const found = values.map((value) => ({ value, rank: closest(value) })).filter((one) => one.rank < 3).sort((a, b) => a.rank - b.rank)
  const rest = /^[^,\s]*/.exec(line.slice(cursor))?.[0] ?? ''
  return answer(found.map((one) => one.value), cursor - last.length, cursor + rest.length, values.some((value) => value.path === last))
}

/**
 * What can go at the cursor. `module` is the one the editor was opened from: its tasks come first.
 * `used` are the paths of the tasks run most, offered before anything is typed.
 */
export const complete = (index: TaskIndex, line: string, cursor: number, module: string | null, used: readonly string[] = []): Completion => {
  const { words } = scanWords(line)
  const at = words.findIndex((word) => word.start < cursor && cursor <= word.end)
  const value = completeValue(index, line, cursor, words, at)
  if (value) return value
  if (at < 0) {
    const often = used.map((path) => index.byPath.get(path.toLowerCase())).filter((task): task is KnownTask => task !== undefined)
    return answer(often.slice(0, MAX_SUGGESTIONS), cursor, cursor, true)
  }
  const here = words[at]
  const stepStart = words.findIndex((word) => word.step === here.step)
  const step = words.slice(stepStart, at + 1).map((word) => word.text)
  const excluding = index.tool === 'gradle' && ['-x', '--exclude-task'].includes(step[step.length - 2])
  if (here.quoted || here.text.startsWith('-') || !(isTask(step, step.length - 1, index.tool) || excluding)) return answer([], cursor, cursor, true)

  // Words before this one that name no task are part of the search: "ord seed".
  const isPart = (i: number): boolean => {
    const { text, quoted } = words[i]
    const low = text.toLowerCase()
    return !quoted && isTask(step, i - stepStart, index.tool) && !isLauncher(step, i - stepStart) && !index.byPath.has(low) && !index.modules.has(low)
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
  return { line: `${line.slice(0, from)}${word}${/^[ ,]/.test(rest) ? '' : ' '}${rest}`, cursor: from + word.length + 1 }
}

/**
 * The full path of a typed task, spelled as the tool does. A bare name is a Gradle task of the module the editor
 * was opened from; without one it stays bare, and Gradle runs it in every module that has it. With Maven, options
 * say where a task runs (maven-words.ts).
 */
const fullPath = ({ tool, byPath }: TaskIndex, text: string, module: string | null): string => {
  const path = tool === 'maven' || text.startsWith(':') ? text : text.includes(':') ? `:${text}` : module ? `:${module}:${text}` : text
  return byPath.get(path.toLowerCase())?.path ?? path
}

/** The line as it is saved and run: with full paths. */
export const completeLine = (index: TaskIndex, line: string, module: string | null): string =>
  joinSteps(stepsOf(line).map((step) => step.map((word, i) => (isTask(step, i, index.tool) ? fullPath(index, word, module) : word))))

/**
 * What to know before running the line. `all` says that the index holds every task, so that a task it does
 * not have may not exist. Nothing is said about the words `typing` covers: they are not done yet.
 */
export const notesOn = (index: TaskIndex, line: string, module: string | null, all: boolean, typing: Pick<Completion, 'from' | 'to'> = { from: -1, to: -1 }): string[] => {
  const { words } = scanWords(line)
  const notes = words.map((word, at) => {
    const step = words.slice(words.findIndex((one) => one.step === word.step), at + 1).map((one) => one.text)
    const i = step.length - 1
    if ((word.start < typing.to && word.end >= typing.from) || !isTask(step, i, index.tool) || isLauncher(step, i)) return ''
    const path = fullPath(index, word.text, module)
    const known = index.byPath.has(path.toLowerCase())
    // A goal can be of any plugin, whether the poms name it or not.
    if (index.tool === 'maven') return known || path.includes(':') ? '' : `Maven has no phase named ${path}.`
    const count = path.startsWith(':') ? Number(known) : (index.modules.get(path.toLowerCase()) ?? 0)
    if (count > 1) return `${path} runs in all ${count} modules that have it.`
    return all && count === 0 ? `Gradle did not list ${path}.` : ''
  })
  return [...new Set(notes.filter(Boolean))]
}

/**
 * The tasks of a line that the index does not have. Maven takes a goal of any plugin, whether the poms name it or not,
 * and Gradle a bare name that any module has.
 */
export const unknownTasks = (index: TaskIndex, line: string): string[] =>
  stepsOf(line).flatMap((step) =>
    step
      .filter((_, i) => isTask(step, i, index.tool))
      .map((word) => fullPath(index, word, null))
      .filter((path) => !index.byPath.has(path.toLowerCase()) && !(index.tool === 'gradle' ? index.modules.has(path.toLowerCase()) : path.includes(':')))
  )
