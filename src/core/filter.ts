// Search and trimming shared by the worker and the panel.
// Orca refuses panel <-> worker answers over 1 MiB, and a big Gradle build has thousands of tasks:
// the worker only sends the Gradle module tasks the panel can show (see trimForPanel).
import type { ScriptProject } from './types'

/** Most Gradle module task rows one scan answer carries: well under the 1 MiB limit. */
export const MAX_MODULE_ROWS = 3000

const matches = (needle: string, ...values: string[]): boolean => values.some((v) => v.toLowerCase().includes(needle))

/** Projects with only the scripts that match the search (name, command, task group or project). */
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

const isModule = (project: ScriptProject): boolean => Boolean(project.gradle?.taskPrefix)

export type ViewRequest = {
  /** Gradle module nodes shown open in the panel: they get every task. */
  open?: string[]
  /** The search box: every module gets its matching tasks. */
  query?: string
  /** A workspace id: only the search or an open module changed since its last scan, which can answer. */
  sameScanOf?: string
}

/**
 * What one scan answer carries. package.json projects and build-wide Gradle nodes go whole. Gradle
 * modules carry `taskCount` and only: every task when open, the matching ones while searching, else none.
 * Past MAX_MODULE_ROWS rows, the rest is left out and `truncated` is set.
 */
export const trimForPanel = (projects: readonly ScriptProject[], view: ViewRequest): { projects: ScriptProject[]; truncated: boolean } => {
  const open = new Set(view.open ?? [])
  const query = (view.query ?? '').trim()
  let budget = MAX_MODULE_ROWS
  let truncated = false
  const trimmed = projects.map((project): ScriptProject => {
    if (!isModule(project)) return project
    let scripts = open.has(project.path) ? project.scripts : query ? (filterProjects([project], query)[0]?.scripts ?? []) : []
    if (scripts.length > budget) {
      scripts = scripts.slice(0, budget)
      truncated = true
    }
    budget -= scripts.length
    return { ...project, scripts, taskCount: project.scripts.length }
  })
  return { projects: trimmed, truncated }
}
