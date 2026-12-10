// Gradle support, pure logic over a tiny file port: finds the Gradle builds of a workspace and their
// modules, lists tasks from the build files (instant) or from `gradlew tasks --all` output (complete),
// and turns a build into the panel's nodes. Never runs Gradle itself: see gradle-runner.ts.
import { isTask, joinSteps, savedScript, stepsOf } from './command-line'
import type { GradleBuildInfo, SavedCommand, ScriptInfo, ScriptProject } from './types'

/** The files of a workspace; node-fs.ts reads the real ones. */
export type FsPort = { readText: (path: string) => string | null; listDirs: (path: string) => string[]; listFiles?: (path: string) => string[] }

const SETTINGS_FILES = ['settings.gradle.kts', 'settings.gradle'] as const
const BUILD_FILES = ['build.gradle.kts', 'build.gradle'] as const
const WRAPPER_FILES = ['gradlew', 'gradlew.bat'] as const

/** Folders never walked when looking for builds or modules. Hidden folders are skipped too. */
const SKIP_DIRS = new Set(['build', 'buildSrc', 'gradle', 'node_modules', 'out', 'target', 'bin', 'src', 'dist', 'coverage', 'vendor', 'tmp'])

/** Tasks listed before Gradle has answered (or when it cannot): what every Java build has. */
const COMMON_TASKS = ['assemble', 'build', 'check', 'clean', 'test'] as const
const ROOT_ONLY_TASKS = ['tasks'] as const

export type GradleTask = { name: string; group: string; description: string }

/** Tasks per module path: '' is the root project, 'a:b' is module :a:b. */
export type ModuleTasks = Record<string, GradleTask[]>

export type GradleModuleDef = {
  /** 'app' or 'libs:core', without the leading colon. */
  path: string
  dir: string
  /** The module folder relative to the workspace root. */
  relPath: string
  buildFile: string | null
}

export type GradleBuildDef = {
  /** The folder holding settings.gradle(.kts), or the lone build file. Also the build's id. */
  dir: string
  name: string
  relPath: string
  settingsFile: string | null
  buildFile: string | null
  /** The folder holding gradlew: the build's own, else the nearest parent's up to the workspace root. */
  wrapperDir: string | null
  modules: GradleModuleDef[]
  /** Tasks read from the build files, used until Gradle lists the real ones. */
  fileTasks: ModuleTasks
  /** Build files whose change makes a task list from Gradle out of date. */
  watchFiles: string[]
}

type FileFs = FsPort & { listFiles?: (path: string) => string[] }

const join = (dir: string, name: string): string => (dir.endsWith('/') ? dir + name : `${dir}/${name}`)

const parentOf = (dir: string): string => {
  const index = dir.replace(/\/+$/, '').lastIndexOf('/')
  return index <= 0 ? dir : dir.slice(0, index)
}

const baseName = (path: string): string => path.replace(/\/+$/, '').split('/').pop() || path

const relativeTo = (root: string, path: string): string => {
  const base = root.replace(/\/+$/, '')
  if (path === base) return '.'
  if (path.startsWith(`${base}/`)) return path.slice(base.length + 1)
  // A module outside the workspace folder (includeFlat from a build at the root): show it as ../x.
  return `../${baseName(path)}`
}

const isUnder = (path: string, dir: string): boolean => path === dir || path.startsWith(`${dir}/`)

type Found = { path: string; text: string } | null

const findFile = (fs: FsPort, dir: string, names: readonly string[]): Found => {
  for (const name of names) {
    const path = join(dir, name)
    const text = fs.readText(path)
    if (text !== null) return { path, text }
  }
  return null
}

/** Drops comments so commented-out includes, plugins and tasks are ignored. Keeps `://` in URLs. */
export const stripComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const literalsAfter = (text: string, keyword: RegExp): string[] => {
  const found: string[] = []
  for (const match of text.matchAll(keyword)) {
    for (const literal of match[1].matchAll(/['"]([^'"\n]+)['"]/g)) {
      const path = literal[1].trim().replace(/^:+/, '')
      if (path && !found.includes(path)) found.push(path)
    }
  }
  return found
}

/**
 * Module paths of a settings file, without the leading colon. `include` modules live below the
 * settings folder ('a:b' in a/b); `includeFlat` ones next to it (../name). `includeBuild` is not a module.
 */
export const parseIncludes = (settings: string): { include: string[]; includeFlat: string[] } => {
  const text = stripComments(settings)
  const args = String.raw`\s*\(?((?:\s*['"][^'"\n]+['"]\s*,?)+)`
  return {
    include: literalsAfter(text, new RegExp(String.raw`\binclude(?!\w)` + args, 'g')),
    includeFlat: literalsAfter(text, new RegExp(String.raw`\bincludeFlat(?!\w)` + args, 'g'))
  }
}

/** `rootProject.name = 'x'` or `rootProject.name = "x"`. */
export const parseRootName = (settings: string): string | null =>
  /rootProject\.name\s*=\s*['"]([^'"\n]+)['"]/.exec(stripComments(settings))?.[1] ?? null

/** Extra tasks a build file's plugins add: `bootRun` for Spring Boot, `run` for `application`. */
export const pluginTasks = (build: string | null): string[] => {
  if (!build) return []
  const text = stripComments(build)
  const tasks: string[] = []
  if (/org\.springframework\.boot/.test(text)) tasks.push('bootRun')
  if (/(?:\bid\s*\(?\s*['"]application['"]|^\s*application\s*$|apply\s*\(?\s*plugin\s*[:=]\s*['"]application['"])/m.test(text)) {
    tasks.push('run')
  }
  return tasks
}

/** Task names a build script declares: `tasks.register('x')`, `tasks.create("x")`, `task x`. */
export const declaredTasks = (script: string | null): string[] => {
  if (!script) return []
  const text = stripComments(script)
  const names = new Set<string>()
  for (const match of text.matchAll(/\btasks\.(?:register|create)\s*(?:<[^>]*>)?\s*\(\s*['"]([\w.-]+)['"]/g)) names.add(match[1])
  for (const match of text.matchAll(/^\s*task(?:\s+|\s*\(\s*)['"]?([A-Za-z_][\w-]*)/gm)) names.add(match[1])
  // `val x by tasks.registering` in Kotlin DSL.
  for (const match of text.matchAll(/\bval\s+(\w+)\s+by\s+tasks\.(?:registering|creating)/g)) names.add(match[1])
  return [...names]
}

/**
 * Gradle arguments for a row: `clean build` in `:app` becomes `:app:clean :app:build`. Options and
 * their values stay as typed: `-x test` excludes `test` everywhere, as on the command line.
 * `quote` protects the prefixed words for the shell: module names come from the repository's files.
 */
export const gradleArgs = (taskPrefix: string, script: string, quote: (word: string) => string = (word) => word): string => {
  const words = script.split(/\s+/).filter(Boolean)
  return words.map((word, i) => quote(taskPrefix && isTask(words, i) ? `${taskPrefix}${word.replace(/^:+/, '')}` : word)).join(' ')
}

const byName = (a: GradleTask, b: GradleTask): number => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })

/**
 * Parses `gradle tasks --all --console=plain` output: "Build tasks" headings over dashes, then
 * `module:path:task - description` lines (no prefix for the root project). The Rules section is skipped.
 */
export const parseTasksOutput = (output: string): ModuleTasks => {
  const lines = output.split(/\r?\n/)
  const tasks: ModuleTasks = {}
  let group: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd()
    if (line && /^-{3,}$/.test((lines[i + 1] ?? '').trim())) {
      const heading = /^(.+) tasks$/.exec(line)?.[1]
      group = heading ? heading.charAt(0).toLowerCase() + heading.slice(1) : null
      i++
      continue
    }
    if (!group) continue
    const match = /^([\w.-]+(?::[\w.-]+)*)(?: - (.*))?$/.exec(line)
    if (!match) continue
    const full = match[1]
    const cut = full.lastIndexOf(':')
    const module = cut < 0 ? '' : full.slice(0, cut)
    ;(tasks[module] ??= []).push({ name: full.slice(cut + 1), group, description: match[2] ?? '' })
  }
  for (const list of Object.values(tasks)) list.sort(byName)
  return tasks
}

const task = (name: string, group = ''): GradleTask => ({ name, group, description: '' })

const uniqueTasks = (names: readonly string[], group = ''): GradleTask[] =>
  [...new Set(names)].map((name) => task(name, group)).sort(byName)

/** Shared scripts in gradle/ (applied with `apply from:`), and buildSrc's build file. */
const sharedScripts = (fs: FileFs, dir: string): string[] => {
  const files = (fs.listFiles?.(join(dir, 'gradle')) ?? []).filter((name) => /\.gradle(\.kts)?$/.test(name)).map((name) => join(join(dir, 'gradle'), name))
  const buildSrc = findFile(fs, join(dir, 'buildSrc'), BUILD_FILES)
  return buildSrc ? [...files, buildSrc.path] : files
}

const findWrapperDir = (fs: FsPort, dir: string, workspaceRoot: string): string | null => {
  const root = workspaceRoot.replace(/\/+$/, '')
  for (let current = dir; ; current = parentOf(current)) {
    if (WRAPPER_FILES.some((name) => fs.readText(join(current, name)) !== null)) return current
    if (!isUnder(current, root) || current === root || parentOf(current) === current) return null
  }
}

/** Module folders from the file tree, for settings that compute their includes in code. */
const discoverModules = (fs: FsPort, dir: string, maxDepth = 2): string[] => {
  const modules: string[] = []
  const visit = (current: string, rel: string, level: number): void => {
    if (level > 0 && findFile(fs, current, BUILD_FILES)) modules.push(rel.split('/').join(':'))
    if (level >= maxDepth) return
    for (const name of fs.listDirs(current)) {
      if (name.startsWith('.') || SKIP_DIRS.has(name)) continue
      visit(join(current, name), rel ? `${rel}/${name}` : name, level + 1)
    }
  }
  visit(dir, '', 0)
  return modules
}

const defineBuild = (fs: FileFs, dir: string, workspaceRoot: string): GradleBuildDef | null => {
  const settings = findFile(fs, dir, SETTINGS_FILES)
  const build = findFile(fs, dir, BUILD_FILES)
  if (!settings && !build) return null

  const { include, includeFlat } = settings ? parseIncludes(settings.text) : { include: [], includeFlat: [] }
  const included = settings && include.length === 0 && includeFlat.length === 0 ? discoverModules(fs, dir) : include
  const moduleDefs: GradleModuleDef[] = [
    ...included.map((path) => ({ path, dir: join(dir, path.split(':').join('/')) })),
    ...includeFlat.map((path) => ({ path, dir: join(parentOf(dir), path) }))
  ].map((module) => ({ ...module, relPath: relativeTo(workspaceRoot, module.dir), buildFile: findFile(fs, module.dir, BUILD_FILES)?.path ?? null }))

  const shared = sharedScripts(fs, dir)
  const rootDeclared = [build?.text ?? null, ...shared.map((path) => fs.readText(path))].flatMap(declaredTasks)
  const fileTasks: ModuleTasks = {
    '': uniqueTasks([...COMMON_TASKS, ...ROOT_ONLY_TASKS, ...pluginTasks(build?.text ?? null), ...rootDeclared])
  }
  for (const module of moduleDefs) {
    const text = module.buildFile ? fs.readText(module.buildFile) : null
    fileTasks[module.path] = uniqueTasks([...COMMON_TASKS, ...pluginTasks(text), ...declaredTasks(text)])
  }

  const properties = join(dir, 'gradle.properties')
  const versions = join(join(dir, 'gradle'), 'libs.versions.toml')
  return {
    dir,
    name: (settings && parseRootName(settings.text)) || baseName(dir),
    relPath: relativeTo(workspaceRoot, dir),
    settingsFile: settings?.path ?? null,
    buildFile: build?.path ?? null,
    wrapperDir: findWrapperDir(fs, dir, workspaceRoot),
    modules: moduleDefs.sort((a, b) => a.path.localeCompare(b.path)),
    fileTasks,
    watchFiles: [
      ...[settings?.path, build?.path].filter((path): path is string => Boolean(path)),
      ...[properties, versions].filter((path) => fs.readText(path) !== null),
      ...shared,
      ...moduleDefs.map((module) => module.buildFile).filter((path): path is string => path !== null)
    ]
  }
}

/**
 * Every Gradle build within `depth` folder levels of the workspace root. A folder with a settings
 * file is a build, and claims its own tree plus its included and includeFlat module folders; a lone
 * build file is a build only where no build claims it. Builds inside a claimed folder are skipped.
 */
export const findGradleBuilds = (fs: FileFs, workspaceRoot: string, depth: number): GradleBuildDef[] => {
  const root = workspaceRoot.replace(/\/+$/, '') || '/'
  const withSettings: string[] = []
  const withBuild: string[] = []
  const visit = (dir: string, level: number): void => {
    if (findFile(fs, dir, SETTINGS_FILES)) withSettings.push(dir)
    else if (findFile(fs, dir, BUILD_FILES)) withBuild.push(dir)
    if (level >= depth) return
    for (const name of fs.listDirs(dir)) {
      if (name.startsWith('.') || SKIP_DIRS.has(name)) continue
      visit(join(dir, name), level + 1)
    }
  }
  visit(root, 0)

  const builds: GradleBuildDef[] = []
  const claimed: string[] = []
  const take = (dir: string): void => {
    if (claimed.some((owner) => isUnder(dir, owner))) return
    const build = defineBuild(fs, dir, root)
    if (!build) return
    builds.push(build)
    claimed.push(dir, ...build.modules.map((module) => module.dir))
  }
  const shallowFirst = (a: string, b: string): number => a.split('/').length - b.split('/').length || a.localeCompare(b)
  withSettings.sort(shallowFirst).forEach(take)
  withBuild.sort(shallowFirst).forEach(take)
  return builds.sort((a, b) => (a.relPath === '.' ? -1 : b.relPath === '.' ? 1 : a.relPath.localeCompare(b.relPath)))
}

/** Node ids: unique per build and module. */
export const buildNodeId = (buildDir: string): string => `gradle:${buildDir}`
export const moduleNodeId = (buildDir: string, modulePath: string): string => `gradle:${buildDir}|:${modulePath}`

const toScript = (prefix: string, launcher: string, item: GradleTask, modules?: number): ScriptInfo => ({
  name: item.name,
  command: `${launcher} ${gradleArgs(prefix, item.name)}`,
  ...(item.group ? { group: item.group } : {}),
  ...(item.description ? { description: item.description } : {}),
  ...(modules !== undefined ? { modules } : {})
})

/** What the panel shows as the command of a typed line: "gradlew :a:x && gradlew :b:y". */
export const lineCommand = (launcher: string, line: string): string => stepsOf(line).map((step) => `${launcher} ${joinSteps([step])}`).join(' && ')

const toSavedScript = (launcher: string, { id, name, line }: SavedCommand): ScriptInfo => ({ name: savedScript(id), command: lineCommand(launcher, line), saved: { id, name, line } })

/**
 * The panel nodes of one build: first the build-wide node (the saved commands, the root project's tasks
 * and every module task name, run without a prefix so Gradle runs it in every module that has it), then one
 * node per module. `tasks` is what Gradle listed, or the build's fileTasks: then `fromGradle` is false
 * and build-wide rows carry no module count, since the files cannot tell which modules a shared
 * script applies to.
 */
export const buildNodes = (
  build: GradleBuildDef,
  tasks: ModuleTasks,
  launcher: string,
  saved: readonly SavedCommand[] = [],
  fromGradle = true
): ScriptProject[] => {
  const relOf = new Map(build.modules.map((module) => [module.path, module.relPath]))
  const modulePaths = [...new Set([...build.modules.map((module) => module.path), ...Object.keys(tasks).filter(Boolean)])].sort()

  const wide = new Map<string, { item: GradleTask; modules: number }>()
  for (const item of tasks[''] ?? []) wide.set(item.name, { item, modules: 0 })
  for (const path of modulePaths) {
    for (const item of tasks[path] ?? []) {
      const entry = wide.get(item.name)
      if (entry) entry.modules++
      else wide.set(item.name, { item, modules: 1 })
    }
  }
  const wideId = buildNodeId(build.dir)
  const wideScripts = [...wide.values()].sort((a, b) => byName(a.item, b.item)).map(({ item, modules }) => toScript('', launcher, item, fromGradle ? modules : undefined))
  const nodes: ScriptProject[] = [
    {
      name: build.name,
      path: wideId,
      relPath: build.relPath,
      tool: 'gradle',
      scripts: [...saved.map((command) => toSavedScript(launcher, command)), ...wideScripts],
      gradle: { buildId: build.dir, taskPrefix: '' }
    }
  ]
  for (const path of modulePaths) {
    const id = moduleNodeId(build.dir, path)
    const prefix = `:${path}:`
    const list = tasks[path] ?? []
    nodes.push({
      name: `:${path}`,
      path: id,
      relPath: relOf.get(path) ?? path.split(':').join('/'),
      tool: 'gradle',
      scripts: list.map((item) => toScript(prefix, launcher, item)),
      gradle: { buildId: build.dir, taskPrefix: prefix }
    })
  }
  return nodes
}

/** The build summary the panel shows on the build's header. */
export const buildInfo = (
  build: GradleBuildDef,
  state: Pick<GradleBuildInfo, 'tasks' | 'stale' | 'error' | 'listedAt'>
): GradleBuildInfo => ({
  id: build.dir,
  name: build.name,
  relPath: build.relPath,
  wrapperDir: build.wrapperDir,
  moduleCount: build.modules.length,
  ...state
})
