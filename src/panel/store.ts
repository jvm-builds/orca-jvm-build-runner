// Panel state and actions, free of DOM so it runs in Node tests. main.ts wires it to the page.
import type { PluginBridgeApi } from 'orca/host'
import type { BuildTimes } from '../core/build-times'
import type { ViewRequest } from '../core/filter'
import { scriptKey } from '../core/runner-state'
import type { RunAnswer, RunnerState, ScanResult, ScriptProject } from '../core/types'

export type ViewTab = 'all' | 'frequent' | 'running'

export type PanelState = {
  scan: ScanResult | null
  runner: RunnerState
  error: string | null
  loading: boolean
  query: string
  tab: ViewTab
  /** Groups the person opened or closed: each flips its default (JS projects open, Gradle modules closed). */
  collapsed: string[]
  /** The Gradle node the command editor shows under, or null. */
  editorAt: string | null
  /** What waits for a second click: a run's key, or "remove:<id>" for a saved command. */
  asking: string | null
  /** How long builds took, or null while the setting is off. */
  times: BuildTimes | null
  timesOpen: boolean
}

/** How long a second click is waited for. */
const ASK_MS = 4000

/** A double click is no second thought. */
export const DOUBLE_CLICK_MS = 500

/** What identifies the delete button of a saved command among what can be asked. */
export const removalOf = (id: string): string => `remove:${id}`

type Request = PluginBridgeApi['request']

export const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

export const createStore = (request: Request, onChange: (state: PanelState) => void, now: () => number = Date.now) => {
  let state: PanelState = {
    scan: null,
    runner: { runs: [], pins: [], sections: [] },
    error: null,
    loading: true,
    query: '',
    tab: 'all',
    collapsed: [],
    editorAt: null,
    asking: null,
    times: null,
    timesOpen: false
  }

  const patch = (next: Partial<PanelState>): void => {
    state = { ...state, ...next }
    onChange(state)
  }

  /** Runs a worker request and shows its failure in the panel instead of throwing. */
  const guard = async (task: () => Promise<Partial<PanelState>>): Promise<void> => {
    try {
      patch({ ...(await task()), error: null })
    } catch (cause) {
      patch({ error: messageOf(cause), loading: false })
    }
  }

  const mutate = (task: () => Promise<RunnerState>) => guard(async () => ({ runner: await task() }))

  let askedAt = 0
  let giveUp: ReturnType<typeof setTimeout> | undefined
  const ask = (asking: string | null): void => {
    clearTimeout(giveUp)
    askedAt = now()
    if (asking) giveUp = setTimeout(() => patch({ asking: null }), ASK_MS)
    patch({ asking })
  }

  /** A click that may take a second one: `act` is told whether this is the second, and answers `ask` to wait for it. */
  const twice = async (id: string, act: (sure: boolean) => Promise<RunAnswer>): Promise<void> => {
    const sure = state.asking === id
    if (sure && now() - askedAt < DOUBLE_CLICK_MS) return
    if (state.asking) ask(null)
    await guard(async () => {
      const { ask: again, ...runner } = await act(sure)
      if (again) ask(id)
      return { runner }
    })
  }

  const findProject = (path: string): ScriptProject | undefined => state.scan?.projects.find((p) => p.path === path)

  /** Gradle module ids look like `gradle:<build>|:<module>`; build-wide nodes have no `|:`. */
  const isModuleId = (id: string): boolean => id.startsWith('gradle:') && id.includes('|:')

  /** What the worker must send: open modules get every task, the search gets its matches. */
  const viewRequest = (): ViewRequest => ({
    open: state.collapsed.filter(isModuleId),
    query: state.query.trim()
  })

  /** Only the newest scan answer is shown: typing fast sends several. */
  let scanSeq = 0
  /** Full scans not answered yet. */
  let scanning = 0

  /** Scans the workspace again. */
  const refresh = async (): Promise<void> => {
    const seq = ++scanSeq
    scanning++
    await guard(async () => {
      const [scan, runner] = await Promise.all([request('scripts.scan', viewRequest()), request('runner.state')])
      return seq === scanSeq ? { scan, runner, loading: false } : {}
    })
    scanning--
  }

  /** Asks for what the search or an open module now shows, from the worker's last scan. */
  const refilter = (): Promise<void> => {
    const id = state.scan?.workspace?.id
    // A scan on its way may be of another workspace: its answer must not be dropped for an older one.
    if (!id || scanning > 0) return refresh()
    const seq = ++scanSeq
    return guard(async () => {
      const scan = await request('scripts.scan', { ...viewRequest(), sameScanOf: id })
      return seq === scanSeq ? { scan } : {}
    })
  }

  const run = (projectPath: string, script: string): Promise<void> => {
    const workspace = state.scan?.workspace
    const project = findProject(projectPath)
    if (!workspace || !project) return Promise.resolve()
    return twice(scriptKey(projectPath, script), (sure) =>
      request('script.run', {
        workspaceId: workspace.id,
        projectPath,
        projectName: project.name,
        packageManager: project.packageManager,
        script,
        ...(project.gradle ? { gradle: project.gradle } : {}),
        ...(sure ? { sure } : {})
      })
    )
  }

  /** Still running (not finished): a row click focuses its terminal instead of running it again. */
  const runningKey = (key: string): boolean => state.runner.runs.some((r) => r.key === key && r.finishedAt === undefined)

  return {
    get: (): PanelState => state,
    refresh,
    refilter,
    run,
    /** Runs a row of the Frequent or Running tab, in the worktree it is listed under. */
    runRow: async (key: string): Promise<void> => {
      const row = state.runner.sections.flatMap((section) => section.rows).find((one) => one.key === key)
      if (!row) return
      const { workspaceId, projectPath, projectName, packageManager, script, gradle } = row
      await twice(key, (sure) =>
        request('script.run', { workspaceId, projectPath, projectName, packageManager, script, ...(gradle ? { gradle } : {}), ...(sure ? { sure } : {}) })
      )
    },
    /** Row click in the All tab: focus the terminal of a running script, run an idle or finished one. */
    activate: (key: string, projectPath: string, script: string) =>
      runningKey(key) ? mutate(() => request('script.focus', { key })) : run(projectPath, script),
    stop: (key: string) => mutate(() => request('script.stop', { key })),
    restart: (key: string) => twice(key, (sure) => request('script.restart', { key, ...(sure ? { sure } : {}) })),
    focus: (key: string) => mutate(() => request('script.focus', { key })),
    pin: (key: string, pinned: boolean) => mutate(() => request('script.pin', { key, pinned })),
    clearUsage: () => mutate(() => request('usage.clear')),
    setRunner: (runner: RunnerState) => patch({ runner }),
    setQuery: (query: string) => patch({ query }),
    setTab: (tab: ViewTab) => patch({ tab }),
    /** Shows a whole tab, whatever was searched before. */
    show: (tab: ViewTab) => patch({ tab, query: '' }),
    viewRequest,
    /** Asks how long builds took. It is an extra: a failure only leaves it out. */
    loadTimes: async (): Promise<void> => {
      const times = await request('build.times').catch(() => null)
      if (times || state.times) patch({ times })
    },
    toggleTimes: () => patch({ timesOpen: !state.timesOpen }),
    /** Flips a group; opening a Gradle module fetches its tasks. */
    toggleProject: async (path: string): Promise<void> => {
      const opening = !state.collapsed.includes(path)
      patch({ collapsed: opening ? [...state.collapsed, path] : state.collapsed.filter((p) => p !== path) })
      if (opening && isModuleId(path)) await refilter()
    },
    /** Shows the command editor under a Gradle node; null hides it. */
    showEditor: (editorAt: string | null) => patch({ editorAt }),
    /** Deletes a saved command, on the second click. */
    removeCommand: async (id: string): Promise<void> => {
      let removed = false
      await twice(removalOf(id), async (sure) => {
        if (!sure) return { ...state.runner, ask: true }
        removed = true
        return request('command.remove', { id })
      })
      if (removed) await refresh()
    },
    /** Asks Gradle for a build's tasks again; the panel rescans now (Loading…) and when Gradle is done. */
    refreshGradle: async (buildId: string): Promise<void> => {
      await guard(async () => {
        await request('gradle.refresh', { buildId })
        return {}
      })
      await refresh()
    }
  }
}

export type PanelStore = ReturnType<typeof createStore>
