// The worktrees Orca lists, the focused one, and their terminals.
import type { OrcaWorkerApi } from 'orca/worker'
import { ownerOf } from '../core/sections'
import { isWindows } from '../core/tool-run'
import type { RunEntry, WorkspaceInfo } from '../core/types'
import { worktreeAt, type Worktree } from '../core/worktrees'

export type Place = {
  /** Every worktree and folder on this machine; remote ones cannot be scanned. */
  all: Worktree[]
  /** The focused one, or null when there is none to scan: `notice` says why. */
  current: Worktree | null
  /** What to call the focused workspace, remote ones included. */
  workspace: WorkspaceInfo | null
  notice: string | null
}

type Listed = Worktree & { remote: boolean }

const clean = (path: string): string => path.replace(/\\/g, '/').replace(/(.)\/+$/, '$1')

export type Workspaces = ReturnType<typeof createWorkspaces>

export const createWorkspaces = (orca: OrcaWorkerApi) => {
  let listed: Promise<Listed[]> | undefined

  const load = async (): Promise<Listed[]> => {
    const { workspaces } = await orca.host.call('workspace.list')
    return workspaces.map(({ id, name, path, project, projectId, hostId }) => ({
      id,
      name,
      path: clean(path),
      // Without a project, a folder shares its pins with nothing.
      project: projectId ?? clean(path),
      projectName: project ?? null,
      remote: Boolean(hostId && hostId !== 'local')
    }))
  }

  /** Orca's list, asked once; `fresh` asks again. */
  const list = (fresh = false): Promise<Listed[]> => {
    if (listed && !fresh) return listed
    const asked = load()
    listed = asked
    asked.catch(() => {
      if (listed === asked) listed = undefined
    })
    return asked
  }

  /** Where the person is, among every worktree. */
  const place = async (fresh = false): Promise<Place> => {
    const [context, known] = await Promise.all([orca.host.call('workspace.readContext'), list(fresh)])
    const locals = (rows: readonly Listed[]): Worktree[] => rows.filter((row) => !row.remote)
    const id = context?.workspaceId
    if (!context || !id) return { all: locals(known), current: null, workspace: null, notice: 'Open a workspace to see its builds.' }
    // Some ids embed the folder path after "::"; match by path when the id differs.
    const idPath = id.includes('::') ? clean(id.slice(id.indexOf('::') + 2)) : null
    const find = (rows: readonly Listed[]): Listed | undefined => rows.find((row) => row.id === id) ?? rows.find((row) => row.path === idPath)
    // A worktree created since the list was asked for.
    const rows = find(known) || fresh ? known : await list(true)
    const row = find(rows)
    if (!row) return { all: locals(rows), current: null, workspace: null, notice: 'Could not find the focused workspace folder.' }
    const current = { ...row, id, name: context.displayName || row.name }
    const workspace = { id, name: current.name, path: current.path }
    if (row.remote) return { all: locals(rows), current: null, workspace, notice: 'Remote (SSH) workspaces are not supported yet.' }
    return { all: locals(rows).map((one) => (one === row ? current : one)), current, workspace, notice: null }
  }

  return {
    place,
    /** Every worktree on this machine, as last listed; none when Orca cannot tell. */
    all: (): Promise<Worktree[]> =>
      list().then(
        (rows) => rows.filter((row) => !row.remote),
        () => []
      ),
    /** The worktree a folder is in, such as the one an agent works in. Undefined when Orca does not list it. */
    at: async (dir: string): Promise<Worktree | undefined> => {
      const find = async (fresh: boolean): Promise<Worktree | undefined> => worktreeAt(dir, (await list(fresh)).filter((row) => !row.remote), isWindows())
      // Agents often start in a worktree that was just made.
      return (await find(false)) ?? find(true)
    },
    /** Whether a task runs in the focused worktree. */
    isHere: async (target: Pick<RunEntry, 'workspaceId' | 'projectPath'>): Promise<boolean> => {
      const { all, current } = await place()
      return current !== null && ownerOf(target, all)?.path === current.path
    }
  }
}

export const focusQuietly = async (orca: OrcaWorkerApi, terminalId: string): Promise<void> => {
  try {
    await orca.host.call('terminal.focus', { terminalId })
  } catch (error) {
    orca.log(`focus failed: ${String(error)}`)
  }
}

/**
 * Closes the terminal of a run. False when it is still open: outside the focused workspace, Orca only lets a
 * plugin close what it opened itself, and forgets that when the plugin is disabled.
 */
export const closeTerminal = async (orca: OrcaWorkerApi, { terminalId, workspaceId }: Pick<RunEntry, 'terminalId' | 'workspaceId'>): Promise<boolean> => {
  try {
    await orca.host.call('terminal.close', { terminalId })
    return true
  } catch (error) {
    orca.log(`close failed: ${String(error)}`)
    // Most often it was closed by hand already.
    return orca.host.call('terminal.list', { workspaceId }).then(
      ({ terminals }) => !terminals.some((terminal) => terminal.id === terminalId),
      () => true
    )
  }
}
