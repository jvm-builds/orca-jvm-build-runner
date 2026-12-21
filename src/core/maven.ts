// Maven support, pure logic over the file port: finds the Maven builds of a workspace, their modules, and what can
// run there: Maven's phases, and the goals of the plugins each module has. It reads the poms and their parents like
// Maven does, and the goals from what Maven downloaded. Never runs Maven itself.
import { buildId, type MavenBuild, type MavenModule, type ModuleTasks, type Task } from './build'
import { baseName, findWrapperDir, foldersBelow, join, normalize, parentOf, relativeTo, type FsPort } from './folders'
import { compareTasks, MAIN_PHASES } from './maven-words'
import type { MavenJvm } from './run-options'
import { wrapperFiles } from './tools'
import { allAt, parseXml, textAt, type XmlNode } from './xml'

/** A plugin as it describes itself. `phase` is the one that runs the goal when the pom names none. */
export type PluginGoals = { prefix: string; goals: { name: string; description: string; phase: string }[] }

/** What Maven downloaded; services/maven-repository.ts reads the real one. */
export type Repository = {
  pom: (groupId: string, artifactId: string, version: string) => Pom | null
  /** A plugin of this version, or else the newest one there; null when Maven has not downloaded any. */
  plugin: (groupId: string, artifactId: string, version: string) => PluginGoals | null
}

type Plugin = {
  groupId: string
  artifactId: string
  version: string
  /** False when the modules below do not get it. */
  inherited: boolean
  executions: { id: string; phase: string; goals: string[] }[]
  /** The values its <configuration> gives directly, such as <argLine>. */
  config: Record<string, string>
}

export type Pom = {
  groupId: string
  artifactId: string
  version: string
  parent: { groupId: string; artifactId: string; version: string; relativePath: string } | null
  /** `profile` is the one that brings the module, when that is not on by itself. */
  modules: { path: string; profile: string | null }[]
  profiles: string[]
  properties: Record<string, string>
  plugins: Plugin[]
  managed: Plugin[]
}

const POM = 'pom.xml'

const textOf = (node: XmlNode, ...path: string[]): string => textAt(node, ...path) ?? ''

const asPlugin = (node: XmlNode): Plugin => ({
  groupId: textAt(node, 'groupId') ?? 'org.apache.maven.plugins',
  artifactId: textOf(node, 'artifactId'),
  version: textOf(node, 'version'),
  inherited: textOf(node, 'inherited') !== 'false',
  executions: allAt(node, 'executions', 'execution').map((one) => ({
    id: textOf(one, 'id'),
    // An empty one means that no phase runs it.
    phase: textAt(one, 'phase') === '' ? 'none' : textOf(one, 'phase'),
    goals: allAt(one, 'goals', 'goal').map((goal) => goal.text.trim())
  })),
  config: Object.fromEntries(allAt(node, 'configuration').flatMap((one) => one.children.filter((child) => child.children.length === 0).map((child) => [child.name, child.text.trim()])))
})

/** Whether a profile is on unless the command line says otherwise. */
const isOn = (profile: XmlNode): boolean =>
  textOf(profile, 'activation', 'activeByDefault') === 'true' || textOf(profile, 'activation', 'property', 'name').startsWith('!')

/** What a pom says, with the profiles that are on by themselves. */
export const readPom = (text: string): Pom | null => {
  const root = parseXml(text)
  if (root?.name !== 'project') return null
  const profiles = allAt(root, 'profiles', 'profile')
  const parts = [root, ...profiles.filter(isOn)]
  // Maven 4 calls them subprojects.
  const modulesOf = (node: XmlNode, profile: string | null) =>
    [...allAt(node, 'modules', 'module'), ...allAt(node, 'subprojects', 'subproject')].map((one) => ({ path: one.text.trim(), profile }))
  const [parent] = allAt(root, 'parent')
  return {
    groupId: textAt(root, 'groupId') ?? textOf(root, 'parent', 'groupId'),
    artifactId: textOf(root, 'artifactId'),
    version: textAt(root, 'version') ?? textOf(root, 'parent', 'version'),
    parent: parent
      ? { groupId: textOf(parent, 'groupId'), artifactId: textOf(parent, 'artifactId'), version: textOf(parent, 'version'), relativePath: textAt(parent, 'relativePath') ?? `../${POM}` }
      : null,
    modules: [...parts.flatMap((node) => modulesOf(node, null)), ...profiles.filter((one) => !isOn(one)).flatMap((one) => modulesOf(one, textAt(one, 'id')))].filter((one) => one.path),
    profiles: profiles.flatMap((one) => textAt(one, 'id') || []),
    properties: Object.fromEntries(parts.flatMap((node) => allAt(node, 'properties')).flatMap((node) => node.children.map((one) => [one.name, one.text.trim()]))),
    plugins: parts.flatMap((node) => allAt(node, 'build', 'plugins', 'plugin')).map(asPlugin),
    managed: parts.flatMap((node) => allAt(node, 'build', 'pluginManagement', 'plugins', 'plugin')).map(asPlugin)
  }
}

/** The first sentence of a description, which is a piece of HTML. */
const firstSentence = (html: string): string => {
  const text = html.replace(/<[^>]*>/g, ' ').replace(/\{@\w+\s+([^}]*)\}/g, '$1').replace(/\s+/g, ' ').trim()
  return /^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text
}

/** What a plugin says of itself in "META-INF/maven/plugin.xml". */
export const readPlugin = (text: string): PluginGoals | null => {
  const root = parseXml(text)
  const prefix = root?.name === 'plugin' ? textAt(root, 'goalPrefix') : null
  if (!root || !prefix) return null
  const goals = allAt(root, 'mojos', 'mojo').map((one) => ({ name: textOf(one, 'goal'), description: firstSentence(textOf(one, 'description')), phase: textOf(one, 'phase') }))
  // Nearly every plugin has a "help" that explains the others.
  return { prefix, goals: goals.filter(({ name }) => name && name !== 'help') }
}

const groupBy = <T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> => {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

/** A pom, then its parents, the nearest first. */
type Lineage = readonly Pom[]

/** Puts in the values of "${...}", as far as the poms tell them. */
const fill = (text: string, lineage: Lineage, depth = 0): string =>
  !text.includes('${') || depth > 8
    ? text
    : text.replace(/\$\{([^}]+)\}/g, (whole, name: string) => {
        const own = /^(?:(?:project|pom)\.)?(groupId|artifactId|version)$/.exec(name)?.[1] as 'groupId' | 'artifactId' | 'version' | undefined
        const value = own ? lineage[0][own] : lineage.find((pom) => Object.hasOwn(pom.properties, name))?.properties[name]
        return value === undefined ? whole : fill(value, lineage, depth + 1)
      })

/** The plugins a pom ends up with: its own and those of its parents, completed by what they manage. */
const pluginsOf = (lineage: Lineage): Plugin[] => {
  const keyOf = (plugin: Plugin): string => `${fill(plugin.groupId, lineage)}:${fill(plugin.artifactId, lineage)}`
  const managed = groupBy(lineage.flatMap((pom) => pom.managed), keyOf)
  const declared = groupBy(lineage.flatMap((pom, i) => pom.plugins.filter((one) => i === 0 || one.inherited)), keyOf)
  return [...declared].map(([key, own]) => {
    const all = [...own, ...(managed.get(key) ?? [])]
    const [groupId, artifactId] = key.split(':')
    // An execution with the same id in several poms is one.
    const executions = groupBy(all.flatMap((one) => one.executions), (one) => one.id)
    return {
      groupId,
      artifactId,
      version: fill(all.find((one) => one.version)?.version ?? '', lineage),
      inherited: true,
      // The nearest pom wins, and a plugin's own configuration wins over what manages it.
      config: Object.assign({}, ...[...all].reverse().map((one) => one.config)) as Record<string, string>,
      executions: [...executions].map(([id, same]) => ({ id, phase: same.find((one) => one.phase)?.phase ?? '', goals: [...new Set(same.flatMap((one) => one.goals))] }))
    }
  })
}

/** The plugins that start a JVM, with the setting of theirs that takes JVM options, and the property that sets it. */
const JVM_SETTINGS: Record<string, [setting: string, property: string]> = {
  'maven-surefire-plugin': ['argLine', 'argLine'],
  'maven-failsafe-plugin': ['argLine', 'argLine'],
  'spring-boot-maven-plugin': ['jvmArguments', 'spring-boot.run.jvmArguments']
}

/** How JVM options reach a module (core/run-options.ts): what its poms give argLine, or why only JAVA_TOOL_OPTIONS can. */
const jvmOf = (lineage: Lineage): MavenJvm => {
  // Maven runs the tests without a word in the pom: what manages its plugin applies then too.
  const tests = lineage.flatMap((pom) => pom.managed).filter((one) => JVM_SETTINGS[one.artifactId]?.[0] === 'argLine')
  for (const { artifactId, config } of [...pluginsOf(lineage), ...tests]) {
    const [setting, property] = JVM_SETTINGS[artifactId] ?? []
    // A value in the pom wins over the command line's, unless it names the property as ${...}: Surefire fills @{argLine}
    // from the pom's own property, not from the command line.
    if (setting && Object.hasOwn(config, setting) && !config[setting].includes(`\${${property}}`)) return { kind: 'tool-options', why: `${artifactId} sets its own ${setting} in a pom` }
    if (artifactId === 'jacoco-maven-plugin' && !config.propertyName) return { kind: 'tool-options', why: 'JaCoCo puts its agent in argLine' }
  }
  const own = lineage.find((pom) => Object.hasOwn(pom.properties, 'argLine'))?.properties.argLine ?? ''
  const argLine = fill(own, lineage)
  return argLine.includes('${') ? { kind: 'tool-options', why: 'argLine is set during the build' } : { kind: 'argLine', argLine }
}

/** One way for the whole build, as one command line runs all its modules. */
const buildJvm = (all: readonly MavenJvm[]): MavenJvm => {
  const blocked = all.find((one) => one.kind === 'tool-options')
  if (blocked) return blocked
  const lines = new Set(all.map((one) => (one.kind === 'argLine' ? one.argLine : '')))
  return lines.size > 1 ? { kind: 'tool-options', why: 'its modules have argLines of their own' } : { kind: 'argLine', argLine: [...lines][0] ?? '' }
}

/** "spring-boot-maven-plugin" -> "spring-boot": what Maven calls a plugin that does not say otherwise. */
const prefixOf = (artifactId: string): string => artifactId.replace(/-?maven-?/g, '').replace(/-?plugin-?/g, '')

/** The goal that starts an app, for plugins Maven has not downloaded yet. */
const STARTS: Record<string, string> = { 'spring-boot-maven-plugin': 'run', 'quarkus-maven-plugin': 'dev' }

/** What a plugin lets a module run: its goals, and the executions that are only there for the command line. */
const goalsOf = ({ artifactId, executions }: Plugin, known: PluginGoals | null): Task[] => {
  const prefix = known?.prefix ?? prefixOf(artifactId)
  const toTask = (name: string, description = ''): Task => ({ name: `${prefix}:${name}`, group: '', description })
  if (!known) return Object.hasOwn(STARTS, artifactId) ? [toTask(STARTS[artifactId])] : []
  const goals = new Map(known.goals.map((one) => [one.name, one]))
  return [
    ...known.goals.map((one) => toTask(one.name, one.description)),
    // No phase runs these: "exec:java@seed".
    ...executions.flatMap(({ id, phase, goals: names }) =>
      names.filter((name) => id && (phase || goals.get(name)?.phase || 'none') === 'none').map((name) => toTask(`${name}@${id}`, goals.get(name)?.description))
    )
  ]
}

/** Every Maven build within `depth` folder levels of the workspace root: each pom that no other one lists as its module. */
export const findMavenBuilds = (fs: FsPort, repository: Repository, workspaceRoot: string, depth: number): MavenBuild[] => {
  const root = workspaceRoot.replace(/\/+$/, '') || '/'

  const poms = new Map<string, Pom | null>()
  const load = (file: string): Pom | null => {
    let pom = poms.get(file)
    if (pom === undefined) {
      const text = fs.readText(file)
      poms.set(file, (pom = text === null ? null : readPom(text)))
    }
    return pom
  }
  /** The pom a path stands for: a folder, or the file itself. */
  const pomAt = (path: string): string | null => [join(path, POM), path].find((file) => load(file)) ?? null

  const readLineage = (file: string): Lineage => {
    const lineage: Pom[] = []
    let pom = load(file)
    /** Null once a parent comes from the repository: those above it do too. */
    let at: string | null = file
    while (pom && !lineage.includes(pom)) {
      lineage.push(pom)
      const { parent }: Pom = pom
      if (!parent) break
      const near: string | null = at !== null && parent.relativePath ? pomAt(normalize(join(parentOf(at), parent.relativePath))) : null
      const there: Pom | null = near === null ? null : load(near)
      // Another project can lie where the parent is expected. Maven 4 takes the one there without its name.
      const isParent: boolean = there !== null && (!parent.artifactId || there.artifactId === parent.artifactId) && (!parent.groupId || there.groupId === parent.groupId)
      pom = isParent ? there : repository.pom(parent.groupId, parent.artifactId, parent.version)
      at = isParent ? near : null
    }
    return lineage
  }
  const lineages = new Map<string, Lineage>()
  const lineageOf = (file: string): Lineage => {
    let lineage = lineages.get(file)
    if (!lineage) lineages.set(file, (lineage = readLineage(file)))
    return lineage
  }

  const nameOf = (file: string): string => fill(load(file)?.artifactId ?? '', lineageOf(file)) || baseName(parentOf(file))

  /** The modules of the build in a folder: those its pom lists, and theirs. */
  const modulesIn = (dir: string): MavenModule[] => {
    const found: MavenModule[] = []
    const seen = new Set([join(dir, POM)])
    /** `base` is the folder of the pom, seen from the build's. */
    const visit = (file: string, base: string, profile: string | null): string[] =>
      (load(file)?.modules ?? []).flatMap((one) => {
        const path = normalize(base ? `${base}/${one.path}` : one.path)
        const target = normalize(join(dir, path))
        const pom = pomAt(target)
        if (pom === null || seen.has(pom)) return []
        seen.add(pom)
        const at = parentOf(pom)
        const module: MavenModule = { path, name: nameOf(pom), dir: at, relPath: relativeTo(root, at), pom, below: [], profile: one.profile ?? profile }
        found.push(module)
        // When it is named by its file, its own modules lie next to that.
        module.below = visit(pom, pom === target ? path.split('/').slice(0, -1).join('/') : path, module.profile)
        return [path, ...module.below]
      })
    visit(join(dir, POM), '', null)
    return found.sort((a, b) => a.path.localeCompare(b.path))
  }

  const plugins = new Map<string, PluginGoals | null>()
  const pluginGoals = ({ groupId, artifactId, version }: Plugin): PluginGoals | null => {
    const key = `${groupId}:${artifactId}:${version}`
    let known = plugins.get(key)
    if (known === undefined) plugins.set(key, (known = repository.plugin(groupId, artifactId, version)))
    return known
  }

  const defineBuild = (dir: string, modules: MavenModule[]): MavenBuild => {
    const tasks: ModuleTasks = {}
    const goals = new Map<string, { task: Task; paths: Set<string> }>()
    const missing = new Set<string>()
    const own = join(dir, POM)
    const files: [path: string, pom: string][] = [['', own], ...modules.map((one): [string, string] => [one.path, one.pom])]
    for (const [path, pom] of files) {
      const found = new Map<string, Task>()
      for (const plugin of pluginsOf(lineageOf(pom))) {
        const known = pluginGoals(plugin)
        if (!known) missing.add(plugin.artifactId)
        for (const task of goalsOf(plugin, known)) found.set(task.name, task)
      }
      for (const [name, task] of found) {
        const entry = goals.get(name) ?? { task, paths: new Set<string>() }
        goals.set(name, entry)
        entry.paths.add(path)
      }
      tasks[path] = [...MAIN_PHASES, ...[...found.values()].sort(compareTasks)]
    }
    return {
      tool: 'maven',
      id: buildId('maven', dir),
      dir,
      name: nameOf(own),
      relPath: relativeTo(root, dir),
      wrapperDir: findWrapperDir(fs, dir, root, wrapperFiles('maven')),
      modules,
      tasks,
      goals,
      profiles: [...new Set(files.flatMap(([, pom]) => load(pom)?.profiles ?? []))].sort(),
      jvm: buildJvm(files.map(([, pom]) => jvmOf(lineageOf(pom)))),
      missing: [...missing].sort()
    }
  }

  const found = [root, ...foldersBelow(fs, root, depth).map((one) => one.dir)].filter((dir) => load(join(dir, POM))).map((dir) => ({ dir, modules: modulesIn(dir) }))
  const listed = new Set(found.flatMap(({ modules }) => modules.map((one) => one.pom)))
  return found.filter(({ dir }) => !listed.has(join(dir, POM))).map(({ dir, modules }) => defineBuild(dir, modules))
}
