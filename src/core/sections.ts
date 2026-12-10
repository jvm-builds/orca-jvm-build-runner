// The Frequent and Running tabs: one section per worktree, with the scripts that matter there.
import { savedId, shortLine } from './command-line'
import { isFinished } from './run-status'
import { byUse, splitKey } from './runner-state'
import type { GradleTarget, RunEntry, SectionRow, Tool, UsageEntry, WorktreeSection } from './types'
import { expandKey, worktreeOf, type Worktree } from './worktrees'

/** A folder or Gradle node of a worktree, where scripts run. */
export type SectionNode = {
  name: string
  packageManager: Tool
  gradle?: GradleTarget
  /** Where its scripts live, for the grey text of their rows. */
  place: string
  /** A script's command, and for a saved one its name and steps; null when the node does not have it. */
  scriptOf: (script: string) => { command: string; title?: string; place?: string } | null
}

/** The nodes of one worktree, by id. */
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
  /** How many scripts a section lists for being run often, pinned ones excluded. */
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
 * terminal. Pins and counts are shared, so a script shows in every worktree that has it.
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
        const { name, packageManager, gradle, place } = node
        return { ...row, projectName: name, packageManager, place, ...found, ...(gradle ? { gradle } : {}) }
      }
      // A run stays listed when its script is gone from the files.
      if (!run) return null
      const gradle = run.gradle && { buildId: run.gradle.buildId, taskPrefix: run.gradle.taskPrefix }
      const place = run.line ? (run.title ? shortLine(run.line) : '') : gradle?.taskPrefix ? '' : run.projectName
      return { ...row, projectName: run.projectName, packageManager: run.tool, place, command: run.command, ...(run.title ? { title: run.title } : {}), ...(gradle ? { gradle } : {}) }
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
    return { name: one.name, path: one.path, hint: hintOf(one, current, shown), current: one.path === current?.path, rows: rowsOf(one.id, nodesOf(one), own) }
  })
  const lost = runs.filter((run) => !ownerOf(run, worktrees))
  if (lost.length > 0) sections.push({ name: 'Other workspaces', path: '', hint: '', current: false, rows: rowsOf('', new Map(), lost) })
  return sections.filter((section) => section.current || section.rows.length > 0)
}
