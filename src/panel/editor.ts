// The command editor: what is typed, the suggestions for it, and what its buttons do. Free of DOM like
// store.ts, so it runs in Node tests; editor-box.ts draws it.
import type { PluginBridgeApi } from 'orca/host'
import { insertTask } from '../core/complete'
import type { CommandHelp, RunnerState } from '../core/types'
import { DOUBLE_CLICK_MS, messageOf } from './store'

export type EditorTarget = {
  /** The group the editor shows under. */
  node: string
  buildId: string
  /** The module it was opened from, whose tasks need no path; null for the build. */
  module: string | null
  /** The saved command being changed; unset for a new one. */
  id?: string
  name: string
  line: string
}

export type EditorState = EditorTarget & {
  help: CommandHelp | null
  /** The suggestion Enter puts in, or -1 when Enter saves. */
  active: number
  /** Where the cursor must go: set when a suggestion was put in. */
  cursor: number | null
  error: string | null
  /** The line has a task to confirm: the next click on Run once does run it. */
  asking: boolean
}

type Options = {
  workspaceId: () => string | undefined
  /** Something was saved or started: here is the state after it. */
  done: (runner: RunnerState) => void
  now?: () => number
}

export type Editor = ReturnType<typeof createEditor>

export const createEditor = (request: PluginBridgeApi['request'], onChange: (state: EditorState | null) => void, { workspaceId, done, now = Date.now }: Options) => {
  let state: EditorState | null = null
  /** Only the answer for the newest text counts. */
  let asked = 0
  /** Saving or starting: a second Enter must not do it twice. */
  let busy = false
  let confirmAt = 0

  const set = (next: Partial<EditorState>): void => {
    if (!state) return
    state = { ...state, ...next }
    onChange(state)
  }

  const close = (): void => {
    asked++
    state = null
    onChange(null)
  }

  /** `quiet` only wants the notes: right after a suggestion was put in, or before anything is typed. A cursor of -1 is nowhere: every word has its note. */
  const askHelp = async (cursor: number, quiet = false): Promise<void> => {
    if (!state) return
    const turn = ++asked
    const { buildId, module, line } = state
    try {
      const help = await request('command.help', { buildId, module, line, cursor })
      if (turn !== asked) return
      set(quiet ? { help: { ...help, items: [], more: 0 }, active: -1 } : { help, active: help.items.length > 0 && !help.done ? 0 : -1 })
    } catch (cause) {
      if (turn === asked) set({ help: null, active: -1, error: messageOf(cause) })
    }
  }

  const attempt = async (task: () => Promise<RunnerState | null>): Promise<void> => {
    if (busy) return
    busy = true
    const turn = ++asked
    try {
      const runner = await task()
      // Closed, or opened for another command meanwhile.
      if (runner && turn === asked) close()
      if (runner) done(runner)
    } catch (cause) {
      set({ error: messageOf(cause) })
    } finally {
      busy = false
    }
  }

  return {
    get: (): EditorState | null => state,
    open: (target: EditorTarget): Promise<void> => {
      state = { ...target, help: null, active: -1, cursor: null, error: null, asking: false }
      onChange(state)
      return askHelp(-1, true)
    },
    close,
    setName: (name: string): void => set({ name, error: null }),
    type: (line: string, cursor: number): Promise<void> => {
      set({ line, cursor: null, error: null, asking: false })
      return askHelp(cursor)
    },
    /** Suggestions for where the cursor is, without typing. */
    suggest: (cursor: number): Promise<void> => askHelp(cursor),
    /** Gradle listed the tasks meanwhile. */
    refresh: (): Promise<void> => askHelp(-1, true),
    /** Moves the choice up or down the suggestions. */
    move: (by: 1 | -1): void => {
      const count = state?.help?.items.length ?? 0
      if (state && count > 0) set({ active: state.active < 0 ? (by > 0 ? 0 : count - 1) : (state.active + by + count) % count })
    },
    hide: (): void => {
      if (state?.help) set({ help: { ...state.help, items: [], more: 0 }, active: -1 })
    },
    /** Puts a suggestion in the line. */
    pick: async (index: number): Promise<void> => {
      const path = state?.help?.items[index]?.path
      if (!state?.help || !path) return
      const { line, cursor } = insertTask(state.line, state.help, path)
      set({ line, cursor, help: { ...state.help, items: [], more: 0 }, active: -1, error: null, asking: false })
      await askHelp(cursor, true)
    },
    save: (): Promise<void> =>
      attempt(async () => {
        if (!state) return null
        const { buildId, module, id, name, line } = state
        return request('command.save', { buildId, module, name, line, ...(id ? { id } : {}) })
      }),
    runOnce: (): Promise<void> =>
      attempt(async () => {
        const workspace = workspaceId()
        if (!state || !workspace) return null
        const { buildId, module, line, asking } = state
        if (asking && now() - confirmAt < DOUBLE_CLICK_MS) return null
        const { ask, ...runner } = await request('command.run', { workspaceId: workspace, buildId, module, line, ...(asking ? { sure: true } : {}) })
        if (!ask) return runner
        confirmAt = now()
        set({ asking: true, error: null })
        return null
      })
  }
}
