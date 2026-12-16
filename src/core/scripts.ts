// Scripts: commands of the person's own that no build tool runs, such as "Start the DB". They are kept and run like saved
// commands, under a node of the worktree itself. They only ever come from what the person typed. Pure logic.
import { savedScript } from './command-line'
import type { BuildTarget, SavedCommand, ScriptProject } from './types'

export const SCRIPTS_NAME = 'My scripts'

/** The node that holds them, where a build has its own id: "shell:<the worktree's folder>". */
export const scriptsId = (root: string): string => `shell:${root}`

/** The worktree's folder in that id; null for a build's id. */
export const scriptsRoot = (id: string): string | null => (id.startsWith('shell:') ? id.slice('shell:'.length) : null)

export const scriptsTarget = (root: string): BuildTarget => ({ buildId: scriptsId(root), module: '' })

export const scriptsNode = (root: string, saved: readonly SavedCommand[]): ScriptProject => ({
  name: SCRIPTS_NAME,
  path: scriptsId(root),
  relPath: '.',
  tool: 'shell',
  target: scriptsTarget(root),
  scripts: saved.map(({ id, name, line }) => ({ name: savedScript(id), command: line, saved: { id, name, line } }))
})
