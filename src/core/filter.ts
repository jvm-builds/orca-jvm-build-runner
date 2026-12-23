// Search and trimming shared by the worker and the panel.
// Orca refuses panel <-> worker answers over 1 MiB, and a big build has thousands of tasks:
// the worker only sends the module tasks the panel can show (see trimForPanel).
import type { ScriptProject } from './types'

/** Most module task rows one scan answer carries. */
export const MAX_MODULE_ROWS = 3000

/** Most bytes the projects of one scan answer take. The rest of the 1 MiB is for what it says of the builds. */
export const MAX_ANSWER_BYTES = 850 * 1024

/** Orca drops what is posted to a panel over 256 KiB. */
const MAX_POST_BYTES = 200 * 1024

const encoder = new TextEncoder()
const bytesOf = (value: unknown): number => encoder.encode(JSON.stringify(value)).length

/** What to post to the panels: the state, or null when it is too big for a post. They ask for it then. */
export const postOf = <T>(state: T): T | null => (bytesOf(state) > MAX_POST_BYTES ? null : state)

const matches = (needle: string, ...values: string[]): boolean => values.some((v) => v.toLowerCase().includes(needle))

/** Projects with only the tasks that match the search (name, command, group or project). */
export const filterProjects = (projects: readonly ScriptProject[], query: string): ScriptProject[] => {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...projects]
  return projects
    .map((project) => ({
      ...project,
      scripts: matches(needle, project.name, project.relPath)
        ? project.scripts
        : project.scripts.filter((s) => matches(needle, s.saved?.name ?? s.name, s.command, s.group ?? ''))
    }))
    .filter((project) => project.scripts.length > 0)
}

const isModule = (project: ScriptProject): boolean => project.target.module !== ''

export type ViewRequest = {
  /** Modules shown open in the panel: they get every task. */
  open?: string[]
  /** The search box: every module gets its matching tasks. */
  query?: string
  /** A workspace id: only the search or an open module changed since its last scan, which can answer. */
  sameScanOf?: string
}

/**
 * What one scan answer carries. Build-wide nodes go whole. Modules carry `taskCount` and only: every task when open, the matching ones while searching, else none.
 * Past MAX_MODULE_ROWS rows of modules or MAX_ANSWER_BYTES in all, the rest is left out and `truncated` is set.
 */
export const trimForPanel = (projects: readonly ScriptProject[], view: ViewRequest): { projects: ScriptProject[]; truncated: boolean } => {
  const open = new Set(view.open ?? [])
  const query = (view.query ?? '').trim()
  let rows = MAX_MODULE_ROWS
  let truncated = false
  // The nodes themselves always go: only rows are left out.
  let bytes = MAX_ANSWER_BYTES - bytesOf(projects.map((project) => ({ ...project, scripts: [], taskCount: project.scripts.length })))
  const fitting = (scripts: ScriptProject['scripts'], most: number): ScriptProject['scripts'] => {
    let count = 0
    for (; count < Math.min(scripts.length, most); count++) {
      const size = bytesOf(scripts[count]) + 1
      if (size > bytes) break
      bytes -= size
    }
    if (count === scripts.length) return scripts
    truncated = true
    return scripts.slice(0, count)
  }
  const trimmed = projects.map((project): ScriptProject => {
    if (!isModule(project)) return { ...project, scripts: fitting(project.scripts, Infinity) }
    const scripts = fitting(open.has(project.path) ? project.scripts : query ? (filterProjects([project], query)[0]?.scripts ?? []) : [], rows)
    rows -= scripts.length
    return { ...project, scripts, taskCount: project.scripts.length }
  })
  return { projects: trimmed, truncated }
}
