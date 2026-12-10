// What a worktree holds: its package.json projects and Gradle builds. The focused one goes to the panel
// with every script; the others only say which scripts they have.
import type { OrcaWorkerApi } from 'orca/worker'
import { savedId, shortLine } from '../core/command-line'
import { buildInfo, buildNodes, findGradleBuilds, gradleArgs, lineCommand, type GradleBuildDef } from '../core/gradle'
import { fingerprint, isDirectory } from '../core/gradle-runner'
import { scanFs } from '../core/node-fs'
import { gradleLabel, gradleProgram, type GradleProgram } from '../core/package-manager'
import { scanProjects } from '../core/scanner'
import type { SectionNode, SectionNodes } from '../core/sections'
import type { GradleBuildInfo, SavedCommand, ScanResult, ScriptProject } from '../core/types'
import type { TaskLists } from './gradle-tasks'
import { readSettings, type Settings } from './settings'
import type { Workspaces } from './workspace'

/** The saved commands of a build, by its folder. */
export type CommandsOf = (buildDir: string) => readonly SavedCommand[]

/** How long what was found in a worktree answers for it; the focused one is looked at again on each scan. */
const KEPT_MS = 5 * 60 * 1000

export const programFor = (wrapperDir: string | null, settings: Settings): GradleProgram =>
  gradleProgram(wrapperDir, settings.distribution, settings.localGradle, settings.localGradle !== '' && isDirectory(settings.localGradle))

export type Scanner = ReturnType<typeof createScanner>

type Found = { at: number; js: ScriptProject[]; builds: GradleBuildDef[] }

export const createScanner = (orca: OrcaWorkerApi, workspaces: Workspaces, lists: TaskLists, savedCommands: () => Promise<CommandsOf>) => {
  /** Builds seen so far, by id, so runs and refreshes find their folder and wrapper. */
  const builds = new Map<string, GradleBuildDef>()
  const found = new Map<string, Found>()

  /** Reads the disk. */
  const look = (root: string, settings: Settings): Found => {
    const fs = scanFs()
    const js = scanProjects(fs, root, { depth: settings.depth, fallback: settings.fallback })
    const result: Found = { at: Date.now(), js, builds: settings.gradle ? findGradleBuilds(fs, root, settings.depth) : [] }
    for (const build of result.builds) builds.set(build.dir, build)
    found.set(root, result)
    return result
  }

  const listGradle = async (defs: readonly GradleBuildDef[], settings: Settings): Promise<{ projects: ScriptProject[]; builds: GradleBuildInfo[] }> => {
    const projects: ScriptProject[] = []
    const infos: GradleBuildInfo[] = []
    const commandsOf = await savedCommands()
    for (const build of defs) {
      const list = lists.get(build.dir)
      const listed = Boolean(list?.tasks)
      projects.push(...buildNodes(build, list?.tasks ?? build.fileTasks, gradleLabel(programFor(build.wrapperDir, settings)), commandsOf(build.dir), listed))
      infos.push(
        buildInfo(build, {
          tasks: lists.isListing(build.dir) ? 'loading' : list?.error ? 'error' : listed ? 'gradle' : 'files',
          stale: listed && list?.fingerprint !== fingerprint(build.watchFiles),
          error: list?.error ?? null,
          listedAt: list?.tasks ? list.listedAt : null
        })
      )
    }
    return { projects, builds: infos }
  }

  let last: ScanResult | null = null
  let scanning: Promise<unknown> = Promise.resolve()

  const scan = async (): Promise<ScanResult> => {
    const [settings, { workspace, notice }] = await Promise.all([readSettings(orca), workspaces.place(true)])
    if (!workspace || notice) return { workspace, projects: [], builds: [], notice }
    const { js, builds: defs } = look(workspace.path, settings)
    const gradle = await listGradle(defs, settings)
    return { workspace, projects: [...js, ...gradle.projects], builds: gradle.builds, notice: null }
  }

  return {
    /** The build of a node the panel shows. */
    build: (buildId: string): GradleBuildDef => {
      const build = builds.get(buildId)
      if (!build) throw new Error('This Gradle build is no longer in the workspace. Refresh the panel.')
      return build
    },
    /** Where the Gradle builds of a worktree are in it, as last looked at. */
    buildPaths: (root: string): string[] => (found.get(root)?.builds ?? []).map((build) => build.relPath),
    /** Every project of the focused worktree with every script: see trimForPanel for what the panel gets. */
    scan: async (): Promise<ScanResult> => {
      const next = scan()
      scanning = next.catch(() => undefined)
      return (last = await next)
    },
    /** Resolves once no scan is on its way: what it finds need not be looked for again. */
    settled: (): Promise<unknown> => scanning,
    /** The last scan when it was of this workspace: searching it or opening a module needs no new one. */
    lastScan: (workspaceId: string | undefined): ScanResult | null => (workspaceId && last?.workspace?.id === workspaceId ? last : null),
    /**
     * Where scripts can run in a worktree. A Gradle node takes any task: only Gradle knows them all, and it
     * is never asked unprompted, so a pinned task shows in a new worktree as soon as its module is there.
     */
    nodesOf: (root: string, settings: Settings, commandsOf: CommandsOf): SectionNodes => {
      const known = found.get(root)
      const { js, builds: defs } = known && Date.now() - known.at < KEPT_MS ? known : look(root, settings)
      const nodes = new Map<string, SectionNode>()
      for (const { name, path, relPath, packageManager, scripts } of js) {
        const place = relPath === '.' ? '' : name
        const commands = new Map(scripts.map((script) => [script.name, { command: script.command }]))
        nodes.set(path, { name, packageManager, place, scriptOf: (script) => commands.get(script) ?? null })
      }
      // A module's tasks go by its name: the build only needs saying when another one has such a module too.
      const modulesOf = (build: GradleBuildDef): string[] => build.modules.map((module) => `:${module.path}`)
      const isShared = (name: string): boolean => defs.filter((build) => modulesOf(build).includes(name)).length > 1
      for (const build of defs) {
        const launcher = gradleLabel(programFor(build.wrapperDir, settings))
        // The module names are enough: no tasks.
        const modules = Object.fromEntries(Object.keys(lists.peek(build.dir)?.tasks ?? build.fileTasks).map((path) => [path, []]))
        const scriptOf = (prefix: string, script: string): ReturnType<SectionNode['scriptOf']> => {
          const id = savedId(script)
          if (!id) return { command: `${launcher} ${gradleArgs(prefix, script)}` }
          const saved = commandsOf(build.dir).find((one) => one.id === id)
          return saved ? { command: lineCommand(launcher, saved.line), title: saved.name, place: shortLine(saved.line) } : null
        }
        for (const { name, path, gradle } of buildNodes(build, modules, launcher)) {
          const place = gradle?.taskPrefix ? (isShared(name) ? build.name : '') : defs.length > 1 ? build.name : ''
          nodes.set(path, { name, packageManager: 'gradle', gradle, place, scriptOf: (script) => scriptOf(gradle?.taskPrefix ?? '', script) })
        }
      }
      return nodes
    },
    /** A setting changed what is looked for. */
    forget: (): void => found.clear()
  }
}
