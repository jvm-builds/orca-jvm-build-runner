// The Frequent and Running tabs: one section per worktree, with the tasks that matter there.
import { savedId, shortLine } from './command-line'
import { isFinished } from './run-status'
import { byUse, splitKey } from './runner-state'
import type { BuildTarget, RunEntry, RunTool, SectionBuild, SectionRow, UsageEntry, WorktreeSection } from './types'
import { expandKey, worktreeOf, type Worktree } from './worktrees'

/** A build or module of a worktree, where tasks run, or its scripts. */
export type SectionNode = {
  name: string
  tool: RunTool
  target: BuildTarget
  /** A task's command, and for a saved one its name and steps; null when the node does not have it. */
  scriptOf: (script: string) => { command: string; title?: string; place?: string } | null
}

/** The nodes of one worktree, by id: those of each build in the All tab's order, the build-wide one first. */
export type SectionNodes = ReadonlyMap<string, SectionNode>

export type SectionsInput = {
  /** Every worktree Orca lists. */
  worktrees: readonly Worktree[]
  /** The focused one. */
  current: Worktree | null
  runs: readonly RunEntry[]
  /** Pins and run counts, under shared keys. */
  pins: readonly string[]
  usage: readonly UsageEntry[]
  /** How many tasks a section lists for being run often, pinned ones excluded. */
  limit: number
  nodesOf: (worktree: Worktree) => SectionNodes
}

/** The worktree a run was started in. */
export const ownerOf = (run: Pick<RunEntry, 'workspaceId' | 'projectPath'>, worktrees: readonly Worktree[]): Worktree | undefined =>
  worktrees.find((one) => one.id === run.workspaceId) ?? worktreeOf(run.projectPath, worktrees)

/** The focused worktree, the others of its project, then those of other projects that have a run listed. */
export const worktreesShown = ({ worktrees, current, runs }: Pick<SectionsInput, 'worktrees' | 'current' | 'runs'>): Worktree[] => {
  const busy = new Set(runs.map((run) => ownerOf(run, worktrees)?.path))
  const ordered = [
    ...(current ? [current] : []),
    ...worktrees.filter((one) => one.project === current?.project),
    ...worktrees.filter((one) => busy.has(one.path))
  ]
  // One section per folder: the first mention counts, and Orca can list one folder twice.
  return ordered.filter((one, i) => ordered.findIndex((other) => other.path === one.path) === i)
}

/** What tells a section apart, next to its worktree's name. */
const hintOf = (one: Worktree, current: Worktree | null, shown: readonly Worktree[]): string => {
  if (one.path === current?.path) return 'you are here'
  const folder = shown.some((other) => other !== one && other.name === one.name) ? one.path.slice(one.path.lastIndexOf('/') + 1) : ''
  return [one.project === current?.project ? '' : one.projectName, folder].filter(Boolean).join(' · ')
}

/**
 * Each section lists what runs (newest first), the pins, the most used, then what ended and still has its
 * terminal. Pins and counts are shared, so a task shows in every worktree that has it.
 */
export const buildSections = (input: SectionsInput): WorktreeSection[] => {
  const { worktrees, current, limit, nodesOf } = input
  const runs = [...input.runs].sort((a, b) => b.startedAt - a.startedAt)
  const pinned = new Set(input.pins.flatMap((key) => expandKey(key, worktrees)))
  const counts = new Map([...input.usage].sort(byUse).flatMap(({ key, count }) => expandKey(key, worktrees).map((one) => [one, count] as const)))

  const rowsOf = (workspaceId: string, nodes: SectionNodes, own: readonly RunEntry[]): SectionRow[] => {
    const rowOf = (key: string): SectionRow | null => {
      const { projectPath, script } = splitKey(key)
      const row = { key, workspaceId, projectPath, script, count: counts.get(key) ?? 0, pinned: pinned.has(key) }
      const node = nodes.get(projectPath)
      const run = own.find((one) => one.key === key)
      // A command typed to run once is only known by its run.
      const found = run?.line && !savedId(script) ? null : node?.scriptOf(script)
      if (node && found) {
        const { name, tool, target } = node
        return { ...row, projectName: name, tool, place: '', ...found, target }
      }
      // A run stays listed when its module is gone from the files. The tree says where it runs: the grey text only
      // shows the steps of a command.
      if (!run) return null
      const { tool, target, projectName, command, title, line } = run
      return { ...row, projectName, tool, place: line ? shortLine(line, tool) : '', command, ...(title ? { title } : {}), target }
    }
    const rows = (keys: Iterable<string>): SectionRow[] => [...keys].map(rowOf).filter((row): row is SectionRow => row !== null)
    const ordered = [
      ...rows(own.filter((run) => !isFinished(run)).map((run) => run.key)),
      ...rows(pinned),
      ...rows(counts.keys()).filter((row) => !row.pinned).slice(0, Math.max(0, limit)),
      ...rows(own.map((run) => run.key))
    ]
    return [...new Map(ordered.map((row) => [row.key, row] as const)).values()]
  }

  const shown = worktreesShown(input)
  const sections = shown.map((one): WorktreeSection => {
    const own = runs.filter((run) => ownerOf(run, worktrees)?.path === one.path)
    const nodes = nodesOf(one)
    const rows = rowsOf(one.id, nodes, own)
    return { name: one.name, path: one.path, hint: hintOf(one, current, shown), current: one.path === current?.path, builds: buildsOf(nodes, rows), rows }
  })
  const lost = runs.filter((run) => !ownerOf(run, worktrees))
  if (lost.length > 0) {
    const rows = rowsOf('', new Map(), lost)
    sections.push({ name: 'Other workspaces', path: '', hint: '', current: false, builds: buildsOf(new Map(), rows), rows })
  }
  return sections.filter((section) => section.current || section.rows.length > 0)
}

/** The folder's name, for a build only known by its id: "gradle:/ws/shop" is "shop". */
const lastName = (buildId: string): string => buildId.slice(buildId.indexOf(':') + 1).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || buildId

/**
 * The builds that hold a row, as the All tab orders them: the scripts first, then the builds. A run whose build is gone
 * from the files keeps one of its own, at the end, named after its folder.
 */
export const buildsOf = (nodes: SectionNodes, rows: readonly SectionRow[]): SectionBuild[] => {
  const used = new Set(rows.map((row) => row.target.buildId))
  const wide = [...nodes.values()].filter((node) => node.target.module === '')
  const builds = [...wide.filter((node) => node.tool === 'shell'), ...wide.filter((node) => node.tool !== 'shell')].map(
    ({ name, tool, target: { buildId } }): SectionBuild => ({ id: buildId, name, tool })
  )
  for (const row of rows) {
    const id = row.target.buildId
    if (builds.some((build) => build.id === id)) continue
    builds.push({ id, name: row.target.module ? lastName(id) : row.projectName, tool: row.tool })
  }
  return builds.filter((build) => used.has(build.id))
}
