// What Gradle and Maven builds have in common: a folder, its modules, and tasks that run in one of them or in all.
// Turns a build into the panel's nodes. gradle.ts and maven.ts find the builds.
import { joinSteps, savedScript, stepsOf } from './command-line'
import { compareTasks, placeWords } from './maven-words'
import type { MavenJvm } from './run-options'
import type { BuildInfo, SavedCommand, ScriptInfo, ScriptProject, Tool } from './types'

/** `everywhere`: every module has it by nature, so rows need not say how many do. */
export type Task = { name: string; group: string; description: string; everywhere?: true }

/** Tasks by module path; '' is the root project. */
export type ModuleTasks = Record<string, Task[]>

export type ModuleDef = {
  /** What the tool calls it, from the build's root: 'libs:core' with Gradle, 'libs/core' with Maven. */
  path: string
  /** What the panel calls it: ':libs:core', or the artifactId of its pom. */
  name: string
  dir: string
  /** Its folder relative to the workspace root. */
  relPath: string
}

export type MavenModule = ModuleDef & {
  /** Its pom file. */
  pom: string
  /** The modules it groups, and theirs. */
  below: string[]
  /** The profile that brings it, when the build does not have it otherwise. */
  profile: string | null
}

type Build = {
  /** "gradle:<dir>" or "maven:<dir>": a folder can hold a build of each. */
  id: string
  dir: string
  name: string
  relPath: string
  /** The folder holding gradlew or mvnw: the build's own, else the nearest parent's up to the workspace root. */
  wrapperDir: string | null
  /** What the files say. Gradle itself knows more, once it was asked. */
  tasks: ModuleTasks
}

export type GradleBuild = Build & {
  tool: 'gradle'
  modules: ModuleDef[]
  /** Build files whose change makes a task list from Gradle out of date. */
  watchFiles: string[]
}

export type MavenBuild = Build & {
  tool: 'maven'
  modules: MavenModule[]
  /** Every goal, and the modules that have it. */
  goals: ReadonlyMap<string, { task: Task; paths: ReadonlySet<string> }>
  profiles: string[]
  /** Plugins whose goals are not known, as Maven has not downloaded them yet. */
  missing: string[]
  /** How a run's JVM options reach its app and tests. */
  jvm: MavenJvm
}

export type BuildDef = GradleBuild | MavenBuild

/** Ids of builds and of their modules; they are the ids of the panel's nodes too. */
export const buildId = (tool: Tool, dir: string): string => `${tool}:${dir}`
export const moduleNodeId = (build: string, module: string): string => `${build}|:${module}`

export const byName = (a: Task, b: Task): number => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })

/** Which modules have a task, in words: "root project", the name of the only one, "5 modules". */
export const placeText = ({ modules, module }: Pick<ScriptInfo, 'modules' | 'module'>): string =>
  modules === undefined ? '' : modules === 0 ? 'root project' : (module ?? `${modules} modules`)

/** What follows "gradlew" or "mvnw" to run a task in a module, or in every module that has it when `module` is ''. */
export const taskWords = (build: BuildDef, module: string, task: string, alsoMake: boolean): string[] =>
  build.tool === 'maven' ? [...placeWords(build, module, [task], alsoMake), task] : [module ? `:${module}:${task}` : task]

/** What the panel shows as the command of a typed line: "gradlew :a:x && gradlew :b:y". */
export const lineCommand = (launcher: string, line: string): string => stepsOf(line).map((step) => `${launcher} ${joinSteps([step])}`).join(' && ')

export type NodeOptions = {
  saved?: readonly SavedCommand[]
  /** False for a list from Gradle's build files: they cannot tell which modules a shared script applies to. */
  counted?: boolean
  /** Maven: whether a module's phases also build the modules it needs. */
  alsoMake?: boolean
}

/**
 * The panel nodes of one build: first the build-wide node (the saved commands, the root project's tasks and every
 * task name of the modules), then one node per module. `tasks` is what Gradle listed, or the build's own.
 */
export const buildNodes = (build: BuildDef, tasks: ModuleTasks, launcher: string, { saved = [], counted = true, alsoMake = true }: NodeOptions = {}): ScriptProject[] => {
  const { tool, id } = build
  const known = new Map<string, ModuleDef>(build.modules.map((module) => [module.path, module]))
  const paths = [...new Set([...known.keys(), ...Object.keys(tasks).filter(Boolean)])].sort()
  const nameOf = (path: string): string => known.get(path)?.name ?? `:${path}`

  const wide = new Map<string, { task: Task; modules: string[] }>()
  for (const task of tasks[''] ?? []) wide.set(task.name, { task, modules: [] })
  for (const path of paths) {
    for (const task of tasks[path] ?? []) {
      const entry = wide.get(task.name)
      if (entry) entry.modules.push(path)
      else wide.set(task.name, { task, modules: [path] })
    }
  }
  const toScript = (module: string, { name, group, description }: Task): ScriptInfo => ({
    name,
    command: `${launcher} ${taskWords(build, module, name, alsoMake).join(' ')}`,
    ...(group ? { group } : {}),
    ...(description ? { description } : {})
  })
  const whereOf = ({ task, modules }: { task: Task; modules: string[] }): Pick<ScriptInfo, 'modules' | 'module'> =>
    !counted || paths.length === 0 || task.everywhere ? {} : { modules: modules.length, ...(modules.length === 1 ? { module: nameOf(modules[0]) } : {}) }

  const order = tool === 'maven' ? compareTasks : byName
  return [
    {
      name: build.name,
      path: id,
      relPath: build.relPath,
      tool,
      scripts: [
        ...saved.map((command): ScriptInfo => ({ name: savedScript(command.id), command: lineCommand(launcher, command.line), saved: { id: command.id, name: command.name, line: command.line } })),
        ...[...wide.values()].sort((a, b) => order(a.task, b.task)).map((entry) => ({ ...toScript('', entry.task), ...whereOf(entry) }))
      ],
      target: { buildId: id, module: '' }
    },
    ...paths.map((path) => ({
      name: nameOf(path),
      path: moduleNodeId(id, path),
      relPath: known.get(path)?.relPath ?? path.split(':').join('/'),
      tool,
      scripts: (tasks[path] ?? []).map((task) => toScript(path, task)),
      target: { buildId: id, module: path }
    }))
  ]
}

/** The build summary the panel shows on the build's header. */
export const buildInfo = (build: BuildDef, state: Pick<BuildInfo, 'tasks' | 'stale' | 'error' | 'listedAt' | 'auto' | 'due'>): BuildInfo => ({
  id: build.id,
  tool: build.tool,
  name: build.name,
  relPath: build.relPath,
  wrapperDir: build.wrapperDir,
  moduleCount: build.modules.length,
  missing: build.tool === 'maven' ? build.missing : [],
  ...(build.tool === 'maven' && build.jvm.kind === 'tool-options' ? { jvmNote: build.jvm.why } : {}),
  ...state
})
