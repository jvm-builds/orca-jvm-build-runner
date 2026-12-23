// Gradle support, pure logic over the file port: finds the Gradle builds of a workspace and their modules, and lists
// tasks from the build files (instant) or from `gradlew tasks --all` output (complete). Never runs Gradle itself.
import { buildId, byName, type GradleBuild, type ModuleTasks, type Task } from './build'
import { baseName, findFile, findWrapperDir, foldersBelow, isUnder, join, parentOf, relativeTo, type FsPort } from './folders'
import { wrapperFiles } from './tools'

const SETTINGS_FILES = ['settings.gradle.kts', 'settings.gradle'] as const
const BUILD_FILES = ['build.gradle.kts', 'build.gradle'] as const

/** Tasks listed before Gradle has answered (or when it cannot): what every Java build has. */
const COMMON_TASKS = ['assemble', 'build', 'check', 'clean', 'test'] as const
const ROOT_ONLY_TASKS = ['tasks'] as const

/** A string, which can hold what looks like a comment, such as a URL or a file pattern with stars, or else a comment. */
const STRING_OR_COMMENT = /("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g

/** Drops comments so commented-out includes, plugins and tasks are ignored. Keeps strings as they are. */
export const stripComments = (text: string): string => text.replace(STRING_OR_COMMENT, (_all, string?: string) => string ?? '')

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
      // The build names it "build setup"; the heading says "Build Setup".
      group = heading ? heading.toLowerCase() : null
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

const uniqueTasks = (names: readonly string[]): Task[] => [...new Set(names)].map((name) => ({ name, group: '', description: '' })).sort(byName)

/** Shared scripts in gradle/ (applied with `apply from:`), and buildSrc's build file. */
const sharedScripts = (fs: FsPort, dir: string): string[] => {
  const files = (fs.listFiles?.(join(dir, 'gradle')) ?? []).filter((name) => /\.gradle(\.kts)?$/.test(name)).map((name) => join(join(dir, 'gradle'), name))
  const buildSrc = findFile(fs, join(dir, 'buildSrc'), BUILD_FILES)
  return buildSrc ? [...files, buildSrc.path] : files
}

/** Module folders from the file tree, for settings that compute their includes in code. */
const discoverModules = (fs: FsPort, dir: string): string[] =>
  foldersBelow(fs, dir, 2).filter((one) => findFile(fs, one.dir, BUILD_FILES)).map((one) => one.rel.split('/').join(':'))

const defineBuild = (fs: FsPort, dir: string, workspaceRoot: string): GradleBuild | null => {
  const settings = findFile(fs, dir, SETTINGS_FILES)
  const build = findFile(fs, dir, BUILD_FILES)
  if (!settings && !build) return null

  const { include, includeFlat } = settings ? parseIncludes(settings.text) : { include: [], includeFlat: [] }
  const included = settings && include.length === 0 && includeFlat.length === 0 ? discoverModules(fs, dir) : include
  const modules = [
    ...included.map((path) => ({ path, dir: join(dir, path.split(':').join('/')) })),
    ...includeFlat.map((path) => ({ path, dir: join(parentOf(dir), path) }))
  ].map((module) => ({ ...module, buildFile: findFile(fs, module.dir, BUILD_FILES) }))

  const shared = sharedScripts(fs, dir)
  const rootDeclared = [build?.text ?? null, ...shared.map((path) => fs.readText(path))].flatMap(declaredTasks)
  const tasks: ModuleTasks = {
    '': uniqueTasks([...COMMON_TASKS, ...ROOT_ONLY_TASKS, ...pluginTasks(build?.text ?? null), ...rootDeclared])
  }
  for (const { path, buildFile } of modules) {
    const text = buildFile?.text ?? null
    tasks[path] = uniqueTasks([...COMMON_TASKS, ...pluginTasks(text), ...declaredTasks(text)])
  }

  const properties = join(dir, 'gradle.properties')
  const versions = join(join(dir, 'gradle'), 'libs.versions.toml')
  return {
    tool: 'gradle',
    id: buildId('gradle', dir),
    dir,
    name: (settings && parseRootName(settings.text)) || baseName(dir),
    relPath: relativeTo(workspaceRoot, dir),
    wrapperDir: findWrapperDir(fs, dir, workspaceRoot, wrapperFiles('gradle')),
    modules: modules.map(({ path, dir: at }) => ({ path, name: `:${path}`, dir: at, relPath: relativeTo(workspaceRoot, at) })).sort((a, b) => a.path.localeCompare(b.path)),
    tasks,
    watchFiles: [
      ...[settings?.path, build?.path].filter((path): path is string => Boolean(path)),
      ...[properties, versions].filter((path) => fs.readText(path) !== null),
      ...shared,
      ...modules.flatMap((module) => module.buildFile?.path ?? [])
    ]
  }
}

/**
 * Every Gradle build within `depth` folder levels of the workspace root. A folder with a settings
 * file is a build, and claims its own tree plus its included and includeFlat module folders; a lone
 * build file is a build only where no build claims it. Builds inside a claimed folder are skipped.
 */
export const findGradleBuilds = (fs: FsPort, workspaceRoot: string, depth: number): GradleBuild[] => {
  const root = workspaceRoot.replace(/\/+$/, '') || '/'
  const folders = [root, ...foldersBelow(fs, root, depth).map((one) => one.dir)]
  const withSettings = folders.filter((dir) => findFile(fs, dir, SETTINGS_FILES))
  const withBuild = folders.filter((dir) => !withSettings.includes(dir) && findFile(fs, dir, BUILD_FILES))

  const builds: GradleBuild[] = []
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
  return builds
}
