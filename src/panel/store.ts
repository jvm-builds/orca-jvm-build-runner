// Panel state and actions, free of DOM so it runs in Node tests. main.ts wires it to the page.
import type { PluginBridgeApi } from 'orca/host'
import type { BuildTimes } from '../core/build-times'
import type { DebugState, StepKind } from '../core/debug'
import type { ViewRequest } from '../core/filter'
import type { Hooks } from '../core/hooks'
import { ALL_BREAKPOINTS, type OpenVariables } from './debug-view'
import type { BuildInfo, RunnerState, RunTool, ScanResult, ScriptProject } from '../core/types'

export type ViewTab = 'all' | 'frequent' | 'running' | 'debug'

export type PanelState = {
  scan: ScanResult | null
  runner: RunnerState
  error: string | null
  loading: boolean
  query: string
  tab: ViewTab
  /** Nodes the person opened or closed: each flips its default (small builds and Tasks open, modules closed). */
  collapsed: string[]
  /** Whether Gradle's task groups start open: set by "Open all" and "Close all". */
  groupsOpen: boolean
  /** Whether the Tasks nodes start open: "Close all" closes them, "Open all" opens them again. */
  tasksOpen: boolean
  /** Whether builds start open, as "Open all" or "Close all" last said; null until then: by their size. */
  buildsOpen: boolean | null
  /** Task groups the person opened or closed since: each flips groupsOpen. Ids from groupId. */
  groups: string[]
  /** The nodes of the Frequent and Running tabs the person closed: they all start open. Ids from sectionNodeId. */
  sectionsClosed: string[]
  /** The node the command editor shows under, or null. */
  editorAt: string | null
  /** The saved command whose delete button waits for a second click. */
  asking: string | null
  /** The key of the row whose run options editor is open, or null. */
  hooksAt: string | null
  /** How long builds took, or null while the setting is off. */
  times: BuildTimes | null
  timesOpen: boolean
  /** What the Debug tab shows; null until it is asked for. */
  debug: DebugState | null
  /** The connection that is being changed, '' for a new one, or null. */
  connectionAt: string | null
  /** What the opened variables of the paused thread hold. */
  opened: OpenVariables
  /** Whether the stack shows what is not in the project too. */
  allFrames: boolean
}

/** A build with more modules than this starts closed. */
const OPEN_BUILD_MAX_MODULES = 10

/** Whether the person has a build open; a search shows closed ones open too. Its id is that of its build-wide node. */
export const isBuildOpen = ({ buildsOpen, collapsed }: Pick<PanelState, 'buildsOpen' | 'collapsed'>, { id, moduleCount }: Pick<BuildInfo, 'id' | 'moduleCount'>): boolean =>
  (buildsOpen ?? moduleCount <= OPEN_BUILD_MAX_MODULES) !== collapsed.includes(id)

/** The id of the Tasks node of a build with modules: it holds the build-wide tasks, above the modules. */
export const tasksNodeId = (buildId: string): string => `${buildId}|tasks`

/** Whether the Tasks node shows open: it starts open, and a search opens it. */
export const isTasksOpen = ({ tasksOpen, collapsed }: Pick<PanelState, 'tasksOpen' | 'collapsed'>, buildId: string): boolean =>
  tasksOpen !== collapsed.includes(tasksNodeId(buildId))

/** The id of a task group under a node (a build or a module). */
export const groupId = (nodePath: string, group: string): string => `${nodePath}|#${group}`

/** Whether a task group shows open; a search shows them open too. */
export const isGroupOpen = ({ groupsOpen, groups }: Pick<PanelState, 'groupsOpen' | 'groups'>, id: string): boolean => groupsOpen !== groups.includes(id)

/** The builds whose tasks load once they are opened: a search only knows their basic ones. */
export const unloadedBuilds = (builds: readonly BuildInfo[]): BuildInfo[] => builds.filter((build) => build.due && build.listedAt === null)

/** How long a second click is waited for. */
const ASK_MS = 4000

/** A double click is no second thought. */
const DOUBLE_CLICK_MS = 500

type Request = PluginBridgeApi['request']

/** Asks once at a time: when it is wanted again meanwhile, once more at the end, however often. */
const oneAtATime = (ask: () => Promise<void>): (() => Promise<void>) => {
  let going = false
  let again = false
  return async () => {
    again = true
    if (going) return
    going = true
    try {
      while (again) {
        again = false
        await ask()
      }
    } finally {
      going = false
    }
  }
}

export const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

/** `isShown` says whether the person can see the panel: Orca keeps it running while it is hidden. */
export const createStore = (request: Request, onChange: (state: PanelState) => void, now: () => number = Date.now, isShown: () => boolean = () => true) => {
  let state: PanelState = {
    scan: null,
    runner: { runs: [], pins: [], hooks: [], sections: [] },
    error: null,
    loading: true,
    query: '',
    tab: 'all',
    collapsed: [],
    groupsOpen: false,
    tasksOpen: true,
    buildsOpen: null,
    groups: [],
    sectionsClosed: [],
    editorAt: null,
    asking: null,
    hooksAt: null,
    times: null,
    timesOpen: false,
    debug: null,
    connectionAt: null,
    opened: {},
    allFrames: false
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

  let askedAt = 0
  let connected = { id: '', at: 0 }
  let giveUp: ReturnType<typeof setTimeout> | undefined
  const ask = (asking: string | null): void => {
    clearTimeout(giveUp)
    askedAt = now()
    if (asking) giveUp = setTimeout(() => patch({ asking: null }), ASK_MS)
    patch({ asking })
  }

  const mutate = (task: () => Promise<RunnerState>): Promise<void> => {
    if (state.asking) ask(null)
    return guard(async () => ({ runner: await task() }))
  }

  /** Where the debugger is: what was opened there is closed once it moves. */
  const spotOf = (debug: DebugState | null): string => {
    const current = debug?.current
    const stop = debug?.stops.find(({ thread }) => thread === current?.thread)
    return current ? JSON.stringify([current.thread, current.frame, stop?.since]) : ''
  }
  const setDebug = (debug: DebugState): void => patch({ debug, ...(spotOf(debug) === spotOf(state.debug) ? {} : { opened: {} }) })
  const debugging = async (task: () => Promise<DebugState>): Promise<void> => {
    if (state.asking) ask(null)
    try {
      const debug = await task()
      patch({ error: null })
      setDebug(debug)
    } catch (cause) {
      patch({ error: messageOf(cause) })
    }
  }
  /** The same, for a form that shows itself why it failed. */
  const debugForm = async (task: () => Promise<DebugState>): Promise<string | null> => {
    try {
      setDebug(await task())
      return null
    } catch (cause) {
      return messageOf(cause)
    }
  }

  const findProject = (path: string): ScriptProject | undefined => state.scan?.projects.find((p) => p.path === path)

  /** Module ids look like `gradle:<folder>|:<module>`; build-wide nodes have no `|:`. */
  const isModuleId = (id: string): boolean => id.includes('|:')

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
    await loadOpen()
  }

  /** Has the worker load the tasks of these builds, then shows that they are on their way. */
  const load = async (buildIds: string[], asked: boolean): Promise<void> => {
    if (buildIds.length === 0) return
    const { queued } = await request('tasks.load', { buildIds, asked })
    if (queued) await refresh()
  }

  /** Loads what is due among the builds on screen. Nobody asked for it: a failure only leaves them as they are. */
  const loadOpen = async (): Promise<void> => {
    if (state.tab !== 'all' || !isShown()) return
    const due = (state.scan?.builds ?? []).filter((build) => build.due && isBuildOpen(state, build))
    await load(due.map((build) => build.id), false).catch(() => undefined)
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

  /** `debug`: starts it in debug, so that the debugger connects to its JVMs. */
  const run = (projectPath: string, script: string, debug = false): Promise<void> => {
    const workspace = state.scan?.workspace
    const project = findProject(projectPath)
    if (!workspace || !project) return Promise.resolve()
    return mutate(() =>
      request('script.run', {
        workspaceId: workspace.id, projectPath, projectName: project.name, tool: project.tool, script, target: project.target, ...(debug ? { debug } : {})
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
    runRow: async (key: string, debug = false): Promise<void> => {
      const row = state.runner.sections.flatMap((section) => section.rows).find((one) => one.key === key)
      if (!row) return
      const { workspaceId, projectPath, projectName, tool, script, target } = row
      await mutate(() => request('script.run', { workspaceId, projectPath, projectName, tool, script, target, ...(debug ? { debug } : {}) }))
    },
    /** Row click in the All tab: focus the terminal of a running task, run an idle or finished one. */
    activate: (key: string, projectPath: string, script: string) =>
      runningKey(key) ? mutate(() => request('script.focus', { key })) : run(projectPath, script),
    stop: (key: string) => mutate(() => request('script.stop', { key })),
    restart: (key: string) => mutate(() => request('script.restart', { key })),
    focus: (key: string) => mutate(() => request('script.focus', { key })),
    dismiss: (key: string) => mutate(() => request('script.dismiss', { key })),
    keep: (key: string) => mutate(() => request('script.keep', { key })),
    fix: (key: string) => mutate(() => request('script.fix', { key })),
    pin: (key: string, pinned: boolean) => mutate(() => request('script.pin', { key, pinned })),
    clearUsage: () => mutate(() => request('usage.clear')),
    setRunner: (runner: RunnerState) => patch({ runner }),
    /** For a change too big to be posted. Nobody asked for it: a failure only leaves the list as it is. */
    loadRunner: oneAtATime(async () => {
      const runner = await request('runner.state').catch(() => null)
      if (runner) patch({ runner })
    }),
    setQuery: (query: string) => patch({ query }),
    setTab: (tab: ViewTab) => patch({ tab }),
    /** Shows a whole tab, whatever was searched before. */
    show: (tab: ViewTab) => patch({ tab, query: '' }),
    /**
     * The Running tab, for a run an agent started: not while the person uses the panel (`using`: it has the keyboard's
     * focus), nor while the Debug tab shows a paused thread. Says whether it did.
     */
    showRunning: (using: boolean): boolean => {
      const { tab, debug } = state
      if (using || tab === 'running' || (tab === 'debug' && (debug?.stops.length ?? 0) > 0)) return false
      patch({ tab: 'running' })
      return true
    },
    viewRequest,
    /** Asks how long builds took. It is an extra: a failure only leaves it out. */
    loadTimes: async (): Promise<void> => {
      const times = await request('build.times').catch(() => null)
      if (times || state.times) patch({ times })
    },
    toggleTimes: () => patch({ timesOpen: !state.timesOpen }),
    /** Flips a group; opening a module fetches its tasks. */
    toggleProject: async (path: string): Promise<void> => {
      const opening = !state.collapsed.includes(path)
      patch({ collapsed: opening ? [...state.collapsed, path] : state.collapsed.filter((p) => p !== path) })
      if (opening && isModuleId(path)) await refilter()
      if (!isModuleId(path)) await loadOpen()
    },
    /** Opens or closes a node of the Frequent or Running tab. Nothing to fetch: the rows are all there. */
    toggleSectionNode: (id: string) =>
      patch({ sectionsClosed: state.sectionsClosed.includes(id) ? state.sectionsClosed.filter((one) => one !== id) : [...state.sectionsClosed, id] }),
    /** Flips one task group. Nothing to fetch: its tasks are those of its node. */
    toggleGroup: (id: string) => patch({ groups: state.groups.includes(id) ? state.groups.filter((one) => one !== id) : [...state.groups, id] }),
    /**
     * "Open all": every build, Tasks node and task group, those shown later too. The builds that are due then load, as
     * when the person opens one; modules stay as they are, as opening one fetches its tasks. "Close all" closes them all.
     */
    setGroupsOpen: async (open: boolean): Promise<void> => {
      patch({ buildsOpen: open, groupsOpen: open, tasksOpen: open, groups: [], collapsed: open ? state.collapsed.filter(isModuleId) : [] })
      if (open) await loadOpen()
    },
    loadOpen,
    /** Loads the builds that a search knows only the basic tasks of. */
    loadSearched: () =>
      guard(async () => {
        await load(unloadedBuilds(state.scan?.builds ?? []).map((build) => build.id), true)
        return {}
      }),
    /** Whether the tasks of a build load by themselves, in all the worktrees of its project. */
    setAutomatic: async (buildId: string, on: boolean): Promise<void> => {
      await guard(async () => {
        await request('tasks.automatic', { buildId, on })
        return {}
      })
      await refresh()
    },
    /** What runs before and after a row's task, if anything. */
    hooksOf: (key: string): Hooks | undefined => {
      const found = state.runner.hooks.find((one) => one.key === key)
      if (!found) return undefined
      // All of it: the editor shows the options too, and saves what it shows.
      const { key: _key, ...hooks } = found
      return hooks
    },
    /** The folder of a row's worktree: its section's, else the focused one's. Empty when it is not known. */
    folderOf: (key: string): string =>
      (state.runner.sections.find(({ rows }) => rows.some((row) => row.key === key)) ?? state.scan?.workspace)?.path ?? '',
    /** What a row's run options editor offers: its tool, and for Maven why JVM options go through JAVA_TOOL_OPTIONS. */
    kindOf: (key: string): { tool: RunTool; jvmNote: string | null } => {
      const tool = (/^(gradle|maven|shell):/.exec(key)?.[1] ?? 'gradle') as RunTool
      const build = state.scan?.builds.find((one) => key.startsWith(`${one.id}::`) || key.startsWith(`${one.id}|:`))
      return { tool, jvmNote: build?.jvmNote ?? null }
    },
    /** Shows the run options editor under a row; null hides it. */
    showHooks: (hooksAt: string | null) => patch({ hooksAt }),
    /** Saves what runs before and after a row's task, and closes the editor; answers with why it could not. */
    saveHooks: async (key: string, hooks: Hooks): Promise<string | null> => {
      try {
        const runner = await request('hooks.save', { key, ...hooks })
        patch({ runner, hooksAt: state.hooksAt === key ? null : state.hooksAt, error: null })
        return null
      } catch (cause) {
        return messageOf(cause)
      }
    },
    setDebug,
    /** Nobody asked for it: a failure only leaves the tab as it is. */
    loadDebug: oneAtATime(async () => {
      const debug = await request('debug.state').catch(() => null)
      if (debug) setDebug(debug)
    }),
    debug: {
      connect: (id: string): Promise<void> => {
        connected = { id, at: now() }
        return debugging(() => request('debug.connect', { id }))
      },
      /** Its button takes the place of the one that connects: the second click of a double click is not meant for it. */
      disconnect: async (id: string): Promise<void> => {
        if (id === connected.id && now() - connected.at < DOUBLE_CLICK_MS) return
        await debugging(() => request('debug.disconnect', { id }))
      },
      useWorktree: () => debugging(() => request('debug.worktree')),
      showConnection: (connectionAt: string | null) => patch({ connectionAt }),
      saveConnection: async (connection: { id?: string; name: string; port: string }): Promise<string | null> => {
        const problem = await debugForm(() => request('debug.connection.save', connection))
        if (!problem) patch({ connectionAt: null })
        return problem
      },
      /** On the second click. */
      removeConnection: async (id: string): Promise<void> => {
        if (state.asking !== id) return ask(id)
        if (now() - askedAt < DOUBLE_CLICK_MS) return
        await debugging(() => request('debug.connection.remove', { id }))
      },
      offer: async (text: string): Promise<string[]> => (await request('debug.files', { text })).paths,
      openClass: (text: string) => debugForm(() => request('debug.file.open', { text })),
      addBreakpoint: (text: string) => debugForm(() => request('debug.breakpoint.add', { text })),
      setBreakpoint: (id: string, change: { on?: boolean; pause?: 'thread' | 'all' }) => debugging(() => request('debug.breakpoint.set', { id, ...change })),
      removeBreakpoint: (id: string) => debugging(() => request('debug.breakpoint.remove', { id })),
      mute: (on: boolean) => debugging(() => request('debug.breakpoints.mute', { on })),
      /** On the second click. */
      removeBreakpoints: async (): Promise<void> => {
        if (state.asking !== ALL_BREAKPOINTS) return ask(ALL_BREAKPOINTS)
        if (now() - askedAt < DOUBLE_CLICK_MS) return
        await debugging(() => request('debug.breakpoints.remove'))
      },
      openBreakpoint: (id: string) => debugging(() => request('debug.breakpoint.open', { id })),
      select: (thread: string, frame: number) => debugging(() => request('debug.select', { thread, frame })),
      resume: (thread: string | null) => debugging(() => request('debug.resume', { thread })),
      step: (thread: string, kind: StepKind) => debugging(() => request('debug.step', { thread, kind })),
      skip: (thread: string) => debugging(() => request('debug.skip', { thread })),
      toggleFrames: () => patch({ allFrames: !state.allFrames }),
      /** Opens or closes a variable: what it holds is only read then. */
      toggleVariable: async (path: string, object: { id: string; tag: string }): Promise<void> => {
        if (state.opened[path]) {
          const { [path]: _closed, ...opened } = state.opened
          return patch({ opened })
        }
        const spot = spotOf(state.debug)
        patch({ opened: { ...state.opened, [path]: 'loading' } })
        const answer = await request('debug.children', object).then(({ variables }) => variables, messageOf)
        // It went on, or the person closed it meanwhile.
        if (spotOf(state.debug) !== spot || !state.opened[path]) return
        if (typeof answer !== 'string') return patch({ opened: { ...state.opened, [path]: answer } })
        const { [path]: _failed, ...opened } = state.opened
        patch({ opened, error: answer })
      }
    },
    /** Shows the command editor under a node; null hides it. */
    showEditor: (editorAt: string | null) => patch({ editorAt }),
    /** Deletes a saved command, on the second click. */
    removeCommand: async (id: string): Promise<void> => {
      if (state.asking !== id) return ask(id)
      if (now() - askedAt < DOUBLE_CLICK_MS) return
      await mutate(() => request('command.remove', { id }))
      await refresh()
    },
    /** Asks the build tool for a build's tasks; the panel rescans now (Loading…) and when the tool is done. */
    refreshTasks: async (buildId: string): Promise<void> => {
      await guard(async () => {
        await request('tasks.refresh', { buildId })
        return {}
      })
      await refresh()
    }
  }
}

export type PanelStore = ReturnType<typeof createStore>
