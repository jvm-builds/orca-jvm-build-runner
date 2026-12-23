// What a worktree holds: its Gradle and Maven builds. The focused one goes to the panel with every task; the others
// only say which tasks they have.
import type { OrcaWorkerApi } from 'orca/worker'
import { buildInfo, buildNodes, lineCommand, taskWords, type BuildDef, type MavenBuild } from '../core/build'
import { programLabel, programOf, type Program } from '../core/build-command'
import { savedId, shortLine } from '../core/command-line'
import { findGradleBuilds } from '../core/gradle'
import { findMavenBuilds } from '../core/maven'
import { scanFs } from '../core/node-fs'
import { SCRIPTS_NAME, scriptsId, scriptsNode, scriptsTarget } from '../core/scripts'
import type { SectionNode, SectionNodes } from '../core/sections'
import { isDirectory, isSame, type FileStamp } from '../core/tool-run'
import type { BuildInfo, SavedCommand, ScanResult, ScriptProject } from '../core/types'
import type { IsManual } from './manual-builds'
import { createMavenRepositories } from './maven-repository'
import { readSettings, type Settings } from './settings'
import type { TaskList, TaskLists } from './task-lists'
import type { Workspaces } from './workspace'

/** The saved commands of a build, or the scripts of a worktree, by its id. */
export type CommandsOf = (buildId: string) => readonly SavedCommand[]

/** How long what was found in a worktree is not looked for again; the focused one is looked at on each scan. */
const KEPT_MS = 5 * 60 * 1000

export const programFor = ({ tool, wrapperDir }: Pick<BuildDef, 'tool' | 'wrapperDir'>, settings: Settings): Program => {
  const { distribution, local } = settings[tool]
  return programOf(tool, wrapperDir, distribution, local, local !== '' && isDirectory(local))
}

/** The build at the workspace's root first, then by folder. */
const byPlace = (a: BuildDef, b: BuildDef): number =>
  Number(b.relPath === '.') - Number(a.relPath === '.') || a.relPath.localeCompare(b.relPath) || a.tool.localeCompare(b.tool)

type BuildState = Pick<BuildInfo, 'tasks' | 'stale' | 'error' | 'listedAt' | 'auto' | 'due'>

type Sources = {
  lists: TaskLists
  /** Whether a build's tool is being asked for its tasks, or will be. */
  listingOf: (buildId: string) => 'loading' | 'waiting' | null
  savedCommands: () => Promise<CommandsOf>
  manualBuilds: () => Promise<IsManual>
  /** Another worktree than the focused one was looked at again, and has other builds, modules or tasks. */
  changed: () => void
}

export type Scanner = ReturnType<typeof createScanner>

type Found = { at: number; builds: BuildDef[] }

export const createScanner = (orca: OrcaWorkerApi, workspaces: Workspaces, { lists, listingOf, savedCommands, manualBuilds, changed }: Sources) => {
  /** Builds seen so far, by id, so runs and refreshes find their folder and wrapper. */
  const builds = new Map<string, BuildDef>()
  /** The worktree each was seen in. */
  const roots = new Map<string, string>()
  const found = new Map<string, Found>()
  const repositoryFor = createMavenRepositories()

  /** Reads the disk. */
  const look = (root: string, settings: Settings): Found => {
    const fs = scanFs()
    const defs = [...findGradleBuilds(fs, root, settings.depth), ...findMavenBuilds(fs, repositoryFor(settings.maven.args), root, settings.depth)]
    const result: Found = { at: Date.now(), builds: defs.sort(byPlace) }
    for (const build of defs) {
      builds.set(build.id, build)
      roots.set(build.id, root)
    }
    found.set(root, result)
    return result
  }

  const isFresh = ({ at }: Found): boolean => Date.now() - at < KEPT_MS

  /** Worktrees to look at again, one at a time: a big one takes a while, and nothing else runs in the worker meanwhile. */
  const again = new Map<string, Settings>()
  let turn: ReturnType<typeof setTimeout> | undefined
  const lookNext = (): void => {
    turn = undefined
    const [next] = again
    if (!next) return
    const [root, settings] = next
    again.delete(root)
    const before = found.get(root)
    if (before && !isFresh(before)) {
      try {
        const { builds: defs } = look(root, settings)
        if (JSON.stringify(defs) !== JSON.stringify(before.builds)) changed()
      } catch (error) {
        orca.log(`looking for the builds of ${root} failed: ${String(error)}`)
      }
    }
    if (again.size > 0) lookSoon()
  }
  const lookSoon = (): void => {
    turn ??= setTimeout(lookNext, 50)
    // Never keeps the worker process (or a test run) alive on its own.
    ;(turn as unknown as { unref?: () => void }).unref?.()
  }

  /** What was found in a worktree. After a while it is looked at again, but what is known answers at once. */
  const known = (root: string, settings: Settings): Found => {
    const now = found.get(root)
    if (!now) return look(root, settings)
    if (!isFresh(now)) {
      again.set(root, settings)
      lookSoon()
    }
    return now
  }

  /** Why plugins are still missing after Maven was asked for them. */
  const mavenError = ({ missing }: MavenBuild, list: TaskList | null, settings: Settings): string | null => {
    if (!list || missing.length === 0) return null
    if (list.error || list.fingerprint !== missing.join(' ')) return list.error
    return `Maven ended well, but they are not in ${repositoryFor(settings.maven.args).folder}. If it keeps them elsewhere, add -Dmaven.repo.local=<folder> to the setting "Maven: Extra arguments".`
  }

  /** Gradle's list is as good as the build files it was made from; Maven's goals are always those of its files. */
  const stateOf = (build: BuildDef, list: TaskList | null, settings: Settings, isManual: IsManual): BuildState => {
    if (build.tool === 'maven') {
      const error = mavenError(build, list, settings)
      return { tasks: error ? 'error' : build.missing.length === 0 ? 'listed' : 'files', stale: false, error, listedAt: null, auto: 'off', due: false }
    }
    const isNow = (stamp: FileStamp): boolean => isSame(stamp, build.watchFiles, settings.compareContent)
    const listedAt = list?.tasks ? list.listedAt : null
    const stale = list !== null && listedAt !== null && !isNow(list)
    const auto = !settings.autoList ? 'off' : isManual(build.id) ? 'manual' : 'on'
    const failed = list?.failed !== undefined && isNow(list.failed)
    const error = list?.error ?? null
    return {
      // One from before a restart only matters where it keeps the tasks from loading.
      tasks: error || (failed && auto === 'on') ? 'error' : listedAt !== null ? 'listed' : 'files',
      stale,
      error,
      listedAt,
      auto,
      due: auto === 'on' && !failed && (listedAt === null || stale)
    }
  }

  const listTasks = async (root: string, settings: Settings, recent = false): Promise<{ projects: ScriptProject[]; builds: BuildInfo[] }> => {
    const last = found.get(root)
    const { builds: defs } = recent && last && isFresh(last) ? last : look(root, settings)
    const [commandsOf, isManual] = await Promise.all([savedCommands(), manualBuilds()])
    const projects: ScriptProject[] = []
    const infos: BuildInfo[] = []
    for (const build of defs) {
      const list = lists.get(build.id)
      const counted = build.tool === 'maven' || Boolean(list?.tasks)
      projects.push(...buildNodes(build, list?.tasks ?? build.tasks, programLabel(programFor(build, settings)), { saved: commandsOf(build.id), counted, alsoMake: settings.alsoMake }))
      const listing = listingOf(build.id)
      infos.push(buildInfo(build, { ...stateOf(build, list, settings, isManual), ...(listing ? { tasks: listing, due: false } : {}) }))
    }
    // Next to the builds: without one, the panel has nothing to show here.
    if (defs.length > 0) projects.push(scriptsNode(root, commandsOf(scriptsId(root))))
    return { projects, builds: infos }
  }

  let last: ScanResult | null = null
  let scanning: Promise<unknown> = Promise.resolve()

  const scan = async (): Promise<ScanResult> => {
    const [settings, { workspace, notice }] = await Promise.all([readSettings(orca), workspaces.place(true)])
    if (!workspace || notice) return { workspace, projects: [], builds: [], notice }
    return { workspace, ...(await listTasks(workspace.path, settings)), notice: null }
  }

  return {
    /** The build of a node the panel shows. */
    build: (buildId: string): BuildDef => {
      const build = builds.get(buildId)
      if (!build) throw new Error('This build is no longer in the workspace. Refresh the panel.')
      return build
    },
    /** The build as its files are now: looks at its worktree again. Undefined when it is gone. */
    lookAgain: (buildId: string, settings: Settings): BuildDef | undefined => {
      const root = roots.get(buildId)
      return root === undefined ? undefined : look(root, settings).builds.find((one) => one.id === buildId)
    },
    /** The worktree a build was seen in. */
    rootOf: (buildId: string): string | undefined => roots.get(buildId),
    /** Whether Gradle should be asked for the build's tasks without a click, once the panel shows it open. */
    isDue: async (build: BuildDef, settings: Settings): Promise<boolean> => stateOf(build, lists.get(build.id), settings, await manualBuilds()).due,
    /** Where the Gradle builds of a worktree are in it, as last looked at: only Gradle keeps logs to read build times from. */
    gradlePaths: (root: string): string[] => (found.get(root)?.builds ?? []).filter((build) => build.tool === 'gradle').map((build) => build.relPath),
    /** Every project of the focused worktree with every task: see trimForPanel for what the panel gets. */
    scan: async (): Promise<ScanResult> => {
      const next = scan()
      scanning = next.catch(() => undefined)
      return (last = await next)
    },
    /** The builds of any worktree with every task, as their files are now, or were a moment ago with `recent`. What the panel shows stays as it is. */
    tasksIn: (root: string, settings: Settings, recent = false): Promise<Pick<ScanResult, 'projects' | 'builds'>> => listTasks(root, settings, recent),
    /** Resolves once no scan is on its way: what it finds need not be looked for again. */
    settled: (): Promise<unknown> => scanning,
    /** The last scan when it was of this workspace: searching it or opening a module needs no new one. */
    lastScan: (workspaceId: string | undefined): ScanResult | null => (workspaceId && last?.workspace?.id === workspaceId ? last : null),
    /**
     * Where tasks can run in a worktree. A node takes any task: only Gradle knows them all, and it
     * is not asked for this, so a pinned task shows in a new worktree as soon as its module is there.
     */
    nodesOf: (root: string, settings: Settings, commandsOf: CommandsOf): SectionNodes => {
      const { builds: defs } = known(root, settings)
      const nodes = new Map<string, SectionNode>()
      for (const build of defs) {
        const launcher = programLabel(programFor(build, settings))
        // The module names are enough: no tasks.
        const modules = Object.fromEntries(Object.keys(lists.peek(build.id)?.tasks ?? build.tasks).map((path) => [path, []]))
        const scriptOf = (module: string, script: string): ReturnType<SectionNode['scriptOf']> => {
          const id = savedId(script)
          if (!id) return { command: `${launcher} ${taskWords(build, module, script, settings.alsoMake).join(' ')}` }
          const saved = commandsOf(build.id).find((one) => one.id === id)
          return saved ? { command: lineCommand(launcher, saved.line), title: saved.name, place: shortLine(saved.line, build.tool) } : null
        }
        for (const { name, path, tool, target } of buildNodes(build, modules, launcher)) {
          nodes.set(path, { name, tool, target, scriptOf: (script) => scriptOf(target.module, script) })
        }
      }
      if (defs.length > 0) {
        nodes.set(scriptsId(root), {
          name: SCRIPTS_NAME, tool: 'shell', target: scriptsTarget(root),
          scriptOf: (script) => {
            const saved = commandsOf(scriptsId(root)).find((one) => one.id === savedId(script))
            return saved ? { command: saved.line, title: saved.name, place: saved.line } : null
          }
        })
      }
      return nodes
    },
    /** A setting changed what is looked for. */
    forget: (): void => found.clear()
  }
}
