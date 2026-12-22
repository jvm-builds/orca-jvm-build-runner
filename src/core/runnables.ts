// What an agent can run by its name, and which of them it means. Only an exact name starts something: an agent that
// wrote anything else gets the closest names, and picks or asks. Pure logic.
import { joinSteps, stepsOf } from './command-line'
import { SCRIPTS_NAME } from './scripts'
import type { BuildInfo, ScriptProject } from './types'

export type Runnable = {
  /** What the agent calls it: a saved command's name, ":app:test" or "build" with Gradle, "-pl app -am test" with Maven. */
  name: string
  saved: boolean
  /** The command line it stands for. */
  command: string
  description: string
  /** Which build it is of: see buildLabel. SCRIPTS_NAME for a script. */
  build: string
  /** Its row in the panel. */
  project: ScriptProject
  script: string
}

/** A name as it is compared. Gradle takes "app:test" for ":app:test", and people copy "./gradlew" along. */
export const plain = (name: string): string => joinSteps(stepsOf(name)).replace(/^:/, '').toLowerCase()
const spaced = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase()

type Build = Pick<BuildInfo, 'id' | 'relPath' | 'tool'>

/** A build by its folder in the worktree, '.' for the root itself; with its tool when the folder has one of each. */
export const buildLabel = ({ relPath, tool }: Build, builds: readonly Build[]): string =>
  builds.filter((one) => one.relPath === relPath).length > 1 ? `${relPath} (${tool})` : relPath

/** Everything the builds of a worktree can run, saved commands first. */
export const runnablesOf = (projects: readonly ScriptProject[], builds: readonly Build[]): Runnable[] => {
  const labels = new Map(builds.map((build) => [build.id, buildLabel(build, builds)]))
  const all = projects.flatMap((project) =>
    project.scripts.map(({ name, command, description = '', saved }): Runnable => ({
      // A task's command is the launcher, then what names the task.
      name: saved?.name ?? command.slice(command.indexOf(' ') + 1),
      saved: saved !== undefined,
      command,
      description,
      build: project.tool === 'shell' ? SCRIPTS_NAME : (labels.get(project.target.buildId) ?? '.'),
      project,
      script: name
    }))
  )
  // A Maven goal that one module has is the same command on the build's row and on the module's.
  const tasks = new Map<string, Runnable>()
  for (const one of all) if (!one.saved && !tasks.has(`${one.build} ${one.name}`)) tasks.set(`${one.build} ${one.name}`, one)
  return [...all.filter((one) => one.saved), ...tasks.values()]
}

/** Those with exactly this name; a saved command hides the tasks of the same name. Several are of different builds. */
export const namedExactly = (all: readonly Runnable[], asked: string): Runnable[] => {
  const saved = all.filter((one) => one.saved && spaced(one.name) === spaced(asked))
  return saved.length > 0 ? saved : all.filter((one) => !one.saved && plain(one.name) === plain(asked))
}

/** Words that say nothing about a task. */
const FILLERS = new Set(['a', 'an', 'and', 'for', 'in', 'it', 'my', 'of', 'on', 'or', 'please', 'run', 'the', 'then', 'to', 'with'])

/** "flywayMigrate" is asked for with "flyway" and "migrate" too. */
const wordsOf = (text: string): string[] =>
  text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '' && !FILLERS.has(word))

/**
 * How well the words say this one, and how many of them it has. A module or task that is the word counts most
 * (":orders:" more than ":orders_admin:"), then a word of its name, a part of its name, its command or description.
 */
const scoreOf = (one: Runnable, words: readonly string[]): { score: number; found: number } => {
  const name = one.name.toLowerCase()
  const parts = new Set(name.split(/[:\s]+/))
  const own = new Set(wordsOf(one.name))
  const rest = `${one.command} ${one.description}`.toLowerCase()
  const points = words.map((word) => (parts.has(word) ? 4 : own.has(word) ? 3 : name.includes(word) ? 2 : rest.includes(word) ? 1 : 0))
  return { score: points.reduce<number>((sum, point) => sum + point, 0), found: points.filter((point) => point > 0).length }
}

/**
 * Those the words are about, the best first; saved commands before tasks that fit as well. When some have more of the
 * words than others, only those are given: "deploy orders staging" is not about every task of a module called orders.
 */
export const closestTo = (all: readonly Runnable[], query: string): Runnable[] => {
  const words = wordsOf(query)
  const scored = all.map((one) => ({ one, ...scoreOf(one, words) })).filter(({ score }) => score > 0)
  const most = Math.max(0, ...scored.map(({ found }) => found))
  return scored
    .filter(({ found }) => most < 2 || found === most)
    .sort((a, b) => b.score - a.score || Number(b.one.saved) - Number(a.one.saved) || a.one.name.length - b.one.name.length)
    .map(({ one }) => one)
}

/** The words of a query, as they are looked for. */
export const queryWords = (query: string): string[] => wordsOf(query)

/** One line of a list. With a single build in the worktree, its label says nothing. */
export const runnableText = ({ name, saved, command, description, build, project }: Runnable, builds: number): string =>
  `- ${name}${saved ? ` (${project.tool === 'shell' ? 'script' : 'saved command'}: ${command})` : ''}${description ? ` - ${description}` : ''}${builds > 1 ? ` [build: ${build}]` : ''}`
