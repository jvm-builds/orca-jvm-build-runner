// The plugin's worker: answers the panel, scans the worktrees and starts tasks in terminals.
// What must survive a restart (runs, usage counts, pins, saved commands) lives in orca.storage.
import { tmpdir } from 'node:os'
import type { OrcaWorkerApi } from 'orca/worker'
import type { BuildDef } from './core/build'
import { listCommand } from './core/build-command'
import { startOfDays, sumBuildTimes } from './core/build-times'
import { savedId, savedScript } from './core/command-line'
import type { DebugState } from './core/debug'
import type { DebugMove } from './core/debug-keys'
import { postOf, trimForPanel } from './core/filter'
import { cleanScript, scriptHooks, stopsGently } from './core/hooks'
import { isFinished, nameOf, noticesOf, outcomeOf } from './core/run-status'
import { scriptKey } from './core/runner-state'
import { scriptsRoot } from './core/scripts'
import { buildSections } from './core/sections'
import { statusItem } from './core/status-item'
import { isDirectory, isWindows, quietIn } from './core/tool-run'
import type { LastRun, RunEntry, RunnerState, ScanResult } from './core/types'
import { expandKey, type Worktree } from './core/worktrees'
import type { LineInput } from './protocol'
import { startAgentServer } from './services/agent-server'
import { type AgentJob, createAgentTools } from './services/agent-tools'
import { createBuildLogs } from './services/build-logs'
import { cacheDir } from './services/cache-dir'
import { createCell } from './services/cell'
import { createCommandHelp } from './services/command-help'
import { commandsOf, createCommands } from './services/commands'
import { createExitFiles } from './services/exit-files'
import { createFavorites } from './services/favorites'
import { createHooks } from './services/hooks'
import { createDebugger } from './services/debugger'
import { createJavaFiles } from './services/java-files'
import { createLauncher } from './services/launcher'
import { createListingQueue } from './services/listing-queue'
import { createManualBuilds } from './services/manual-builds'
import { createCodeOpener, createFileOpener, createPanelOpener } from './services/orca-cli'
import { createRuns, isRun } from './services/runs'
import { createTestReports } from './services/test-reports'
import { createKeptOutput, KEPT_LINES } from './services/kept-output'
import { countsOf } from './core/test-results'
import { fixPrompt, LINES_READ, ownOutput } from './core/run-report'
import { createScanner, programFor, type CommandsOf } from './services/scan'
import { readSettings, type Settings } from './services/settings'
import { createTaskLists } from './services/task-lists'
import { closeTerminal, createWorkspaces, focusQuietly } from './services/workspace'

/** What ended longer ago than this was missed while Orca was closed: it gets no notification. */
const FRESH_MS = 30_000

/** A panel that loads this soon after a click on the status bar was opened by it. */
const CLICK_MS = 20_000

/** Build files must be still for this long before Gradle is asked about them without a click. */
const SETTLE_MS = 5000

/** The most names a hover in the Debug view reads, as in `order.customer.address.city`. */
const MAX_CHAIN = 12

/** Whether a folder was deleted. A copy of the project in the temp folder, as agents make, was no worktree. */
const isGone = (dir: string): boolean =>
  !isDirectory(dir) && !dir.toLowerCase().startsWith(`${tmpdir().replace(/\\/g, '/').toLowerCase()}/`)

let close: (() => Promise<unknown>) | undefined

/** What the debugger does in the real Orca, and on the person's computer. Tests that name none of it do none. */
type Desktop = {
  /** Shows a file in Orca's editor. */
  openFile: (root: string, path: string, line: number) => Promise<void>
  /** Shows a file in the Debug view. */
  openCode: (root: string, path: string) => Promise<void>
}
const NO_DESKTOP: Desktop = { openFile: async () => undefined, openCode: async () => undefined }

/**
 * `openPanel` shows the plugin's panel in Orca's sidebar. `agentWaitMs`: how long an agent waits for a run; only tests
 * say.
 */
export const activateWith = (openPanel: () => Promise<void>, agentWaitMs?: number, desktop: Partial<Desktop> = {}) => (orca: OrcaWorkerApi): void => {
  const { openFile, openCode } = { ...NO_DESKTOP, ...desktop }
  const workspaces = createWorkspaces(orca)
  const favorites = createFavorites(orca, workspaces.all)
  const commands = createCommands(orca, workspaces.all)
  const hooks = createHooks(orca, workspaces.all)
  const last = createCell<LastRun | null>(orca, 'lastRun', (raw) => (isRun(raw) ? raw : null))
  const exits = createExitFiles(cacheDir())
  const manual = createManualBuilds(orca, workspaces.all)
  const lists = createTaskLists(orca, cacheDir())
  const tasksChanged = (buildId: string): void => orca.panels.post('tasks.changed', { buildId })
  const help = createCommandHelp(lists)
  const buildLogs = createBuildLogs()
  const savedCommands = async (): Promise<CommandsOf> => {
    const [saved, worktrees] = await Promise.all([commands.list(), workspaces.all()])
    return (buildId) => commandsOf(saved, buildId, worktrees)
  }

  const askTool = (build: BuildDef, settings: Settings): Promise<void> => {
    // Modules that only a profile brings can have plugins of their own.
    const profiles = build.tool === 'maven' ? [...new Set(build.modules.flatMap((one) => one.profile ?? []))] : []
    return lists.ask(build, listCommand(programFor(build, settings), isWindows(), settings[build.tool].args, profiles), settings.shell)
  }

  /** Asks Gradle about a build whose turn it is. Files and settings can have changed since it was put in line. */
  const listGradle = async (id: string, asked: boolean): Promise<void> => {
    try {
      const settings = await readSettings(orca)
      const build = scanner.lookAgain(id, settings)
      if (build && (asked || (await scanner.isDue(build, settings)))) await askTool(build, settings)
    } catch (error) {
      orca.log(`listing the tasks of ${id} failed: ${String(error)}`)
    }
  }

  const queue = createListingQueue({
    run: listGradle,
    quietIn: (id) => {
      const build = scanner.build(id)
      return build.tool === 'gradle' ? quietIn(build.watchFiles, SETTLE_MS, Date.now()) : 0
    },
    changed: tasksChanged
  })
  const scanner = createScanner(orca, workspaces, {
    lists,
    listingOf: (id) => queue.stateOf(id) ?? (lists.isListing(id) ? 'loading' : null),
    savedCommands,
    manualBuilds: manual.read,
    changed: () => void publish().catch((error) => orca.log(`telling the panel failed: ${String(error)}`))
  })

  const notify = async (moved: { was: RunEntry; now: RunEntry }[]): Promise<void> => {
    const { notify: when } = await readSettings(orca)
    for (const { was, now } of moved) {
      for (const { title, body, at } of noticesOf(was, now, when)) {
        if (Date.now() - at >= FRESH_MS) continue
        try {
          const { delivered } = await orca.host.call('notifications.show', { title, body })
          if (!delivered) orca.log(`the system refused the notification for ${nameOf(now)}`)
        } catch (error) {
          orca.log(`notification for ${nameOf(now)} failed: ${String(error)}`)
        }
      }
    }
  }

  /** A run in debug ended: the debugger stops listening, and says when no JVM connected though the task succeeded. */
  const debugEnded = async (run: RunEntry): Promise<void> => {
    if (run.debug === undefined || !debug.unlisten(run.id) || run.exitCode !== 0 || run.skipped) return
    const why = 'only a task that starts a Java app of its own, such as bootRun, run or test, can be debugged'
    debug.tell(`${nameOf(run)} ended, and started no Java app to debug: ${why}.`)
    if ((await readSettings(orca)).notify !== 'never') await orca.host.call('notifications.show', { title: `🐞 ${nameOf(run)}`, body: `Nothing to debug: ${why}` })
  }

  /** What agents' runs printed, once the plugin closed their terminal. */
  const output = createKeptOutput()

  /** With "Agents: Run Gradle and Maven only through the plugin" on, an agent's run closes its terminal once it ended. Its row stays. */
  const keepAndClose = async (run: RunEntry): Promise<void> => {
    if (!run.agent || !(await readSettings(orca)).agentsOnly) return
    try {
      const { lines } = await orca.host.call('terminal.read', { terminalId: run.terminalId, maxLines: KEPT_LINES })
      output.keep(run, lines)
    } catch {
      // Nothing to keep: the agent is told its output could not be read.
    }
    await runs.markClosed(run.id)
    await closeTerminal(orca, run)
    await publish()
  }

  const testReports = createTestReports()
  const runs = createRuns(orca, exits, {
    finished: (ended) => {
      for (const run of ended) void debugEnded(run).catch((error) => orca.log(`ending the debugger of ${nameOf(run)} failed: ${String(error)}`))
      for (const run of ended) void keepAndClose(run).catch((error) => orca.log(`closing the terminal of ${nameOf(run)} failed: ${String(error)}`))
      const newest = ended.reduce((a, b) => ((b.finishedAt ?? 0) > (a.finishedAt ?? 0) ? b : a))
      // At once, so that the status bar update that follows shows it.
      void last.update(() => newest).catch((error) => orca.log(`saving the last run failed: ${String(error)}`))
    },
    moved: (moved) => void notify(moved).catch((error) => orca.log(`notification failed: ${String(error)}`)),
    changed: () => void publish().catch((error) => orca.log(`telling the panel failed: ${String(error)}`))
  }, (run) => {
    const results = testReports.of(run)
    return results && countsOf(results)
  })
  close = async () => {
    queue.close()
    agents.close()
    return Promise.all([debug.close(), runs.close(), favorites.flush(), commands.flush(), hooks.flush(), last.flush(), manual.flush()])
  }

  const readState = async (): Promise<RunnerState> => {
    // The panel asks for a scan and the state together: the sections use what that scan finds.
    await scanner.settled()
    const settings = await readSettings(orca)
    // Without Orca's list, the runs still show.
    const { all, current } = await workspaces.place().catch(() => ({ all: [] as Worktree[], current: null }))
    const { pins, usage } = await favorites.read()
    const saved = await savedCommands()
    const list = await runs.list()
    launcher.forgetListeners(list)
    const hooked = await hooks.list()
    const sections = buildSections({
      worktrees: all, current, runs: list, pins, usage, limit: settings.frequentLimit, nodesOf: ({ path }) => scanner.nodesOf(path, settings, saved)
    })
    return { runs: list, pins: pins.flatMap((key) => expandKey(key, all)), hooks: hooked, sections }
  }

  let shown = ''
  const showStatus = async (): Promise<void> => {
    const { statusBar } = await readSettings(orca)
    const item = statusItem(await runs.list(), await last.get(), statusBar)
    const key = JSON.stringify(item)
    if (key === shown) return
    shown = key
    await orca.host.call('statusBar.update', { id: 'runs', ...item })
  }

  const updateStatus = (): void =>
    void showStatus().catch((error) => {
      shown = ''
      orca.log(`status bar failed: ${String(error)}`)
    })

  /** Answers with the state, and tells every open panel and the status bar. */
  const publish = async (): Promise<RunnerState> => {
    updateStatus()
    const state = await readState()
    orca.panels.post('runner.changed', postOf(state))
    return state
  }

  // Orca starts the worker with itself (it has a status bar item), so runs started before are followed
  // again even when the panel stays closed.
  void runs
    .refresh()
    .then(() => launcher.listenAgain())
    .then(() => debug.forgetWorktrees())
    .then(publish)
    .catch((error) => orca.log(`reading the runs failed: ${String(error)}`))
  runs.watch()
  orca.settings.onDidChange(() => {
    scanner.forget()
    void readSettings(orca).then(
      ({ autoList }) => autoList || queue.drop(() => false),
      (error) => orca.log(`reading the settings failed: ${String(error)}`)
    )
    void publish().catch((error) => orca.log(`applying the settings failed: ${String(error)}`))
  })

  const tellDebug = async (): Promise<DebugState> => {
    const state = await debug.state()
    orca.panels.post('debug.changed', postOf(state))
    orca.panels.post('code.changed', null)
    return state
  }
  const debug = createDebugger(orca, {
    workspaces,
    files: createJavaFiles(),
    openFile,
    openCode,
    notify: async (title, body) => {
      if ((await readSettings(orca)).notify !== 'never') await orca.host.call('notifications.show', { title, body })
    },
    stopped: async () => {
      if (!(await readSettings(orca)).debugShowTab) return
      showTab('debug')
      await openPanel()
    },
    changed: () => void tellDebug().catch((error) => orca.log(`telling the panel failed: ${String(error)}`))
  })

  const launcher = createLauncher(orca, { workspaces, scanner, runs, exits, hooks, commands, favorites, debug, publish })

  /** The tab a panel that opens now shows: the one asked for last, when it was asked for less than CLICK_MS ago. */
  let asked: { tab: 'frequent' | 'debug'; at: number } | null = null
  const showTab = (tab: 'frequent' | 'debug'): void => {
    asked = { tab, at: Date.now() }
    orca.panels.post('panel.show', { tab })
  }

  // A click on the status bar item, or "Show frequent tasks" in Orca's "Search everything".
  orca.commands.register('show-frequent', async () => {
    showTab('frequent')
    void last
      .update((run) => (run && !run.seen ? { ...run, seen: true } : run))
      .catch((error) => orca.log(`saving the last run failed: ${String(error)}`))
      .finally(updateStatus)
    try {
      await openPanel()
    } catch (error) {
      // Orca only says that the command failed.
      orca.log(String(error))
      throw error
    }
  })

  orca.panels.handle('panel.tab', async () => ({ tab: asked && Date.now() - asked.at < CLICK_MS ? asked.tab : null }))

  orca.panels.handle('scripts.scan', async (view): Promise<ScanResult> => {
    const { projects, ...scan } = scanner.lastScan(view?.sameScanOf) ?? (await scanner.scan())
    // Nobody looks at the builds of a worktree the person left.
    queue.drop((id) => scanner.rootOf(id) === scan.workspace?.path)
    const trimmed = trimForPanel(projects, view ?? {})
    return { ...scan, projects: trimmed.projects, ...(trimmed.truncated ? { truncated: true } : {}) }
  })

  orca.panels.handle('runner.state', async () => {
    await runs.refresh()
    return readState()
  })

  orca.panels.handle('script.run', async ({ debug: inDebug, ...input }) => {
    const script = input.script.trim()
    if (!script) return publish()
    // A script's JVMs are not started by Gradle or Maven: nothing can give them the option.
    if (inDebug && input.tool === 'shell') throw new Error('A script cannot be started in debug: give its java the option that New connection shows, in the Debug tab.')
    const job = await launcher.upToDate(launcher.jobOf(input, script))
    return launcher.run(inDebug ? { ...job, debug: 0 } : job)
  })

  orca.panels.handle('script.stop', async ({ key }) => {
    const run = await runs.find(key)
    if (run && stopsGently(run.hooks) && !isFinished(run)) {
      // Its row shows the after command meanwhile.
      void launcher.stop(run)
        .catch((error) => orca.log(`stopping ${nameOf(run)} failed: ${String(error)}`))
        .finally(() => void publish().catch((error) => orca.log(`telling the panel failed: ${String(error)}`)))
    } else if (run) await launcher.stop(run)
    return publish()
  })

  orca.panels.handle('script.restart', ({ key }) => launcher.restart(key))

  // An agent's question lists a Gradle build as seeing it open in the panel does, and at once: it waits for the answer.
  const agentListings = {
    start: async (buildIds: readonly string[]): Promise<string[]> => {
      const settings = await readSettings(orca)
      const due: string[] = []
      for (const id of buildIds) if (await scanner.isDue(scanner.build(id), settings)) due.push(id)
      queue.add(due, true)
      // The agent waits, and so does the person who asked it: they are told why.
      if (due.length > 0 && settings.notify !== 'never') {
        const names = due.map((id) => scanner.build(id).name).join(', ')
        await orca.host
          .call('notifications.show', { title: `📋 ${names}`, body: 'An agent asked for the tasks: Gradle lists them all first, which can take a minute' })
          .catch((error) => orca.log(`telling of a listing failed: ${String(error)}`))
      }
      return due
    },
    busy: (buildId: string): boolean => queue.stateOf(buildId) !== null || lists.isListing(buildId)
  }
  /**
   * An agent started a run: with the setting on, a panel shows its Running tab when the run is in the worktree the
   * person is in. Not through `asked`: a panel opened later stays on its tab.
   */
  const showRunning = async (run: RunEntry | undefined): Promise<void> => {
    if (!run || !(await readSettings(orca)).agentsShowRunning) return
    if (await workspaces.isHere(run).catch(() => false)) orca.panels.post('panel.show', { tab: 'running' })
  }
  const launchForAgent = async (job: AgentJob) => {
    const started = await launcher.launch(job)
    if (!started.already) await showRunning(started.run).catch((error) => orca.log(`showing the Running tab failed: ${String(error)}`))
    return started
  }
  const restartForAgent = async (run: RunEntry) => {
    const now = await launcher.restartForAgent(run)
    await showRunning(now).catch((error) => orca.log(`showing the Running tab failed: ${String(error)}`))
    return now
  }
  const agentTools = createAgentTools(orca, { workspaces, scanner, help, runs, launch: launchForAgent, restart: restartForAgent, stop: launcher.stopForAgent, typed: launcher.typedOf, testResults: testReports.of, kept: (run) => output.get(run.id), listings: agentListings, keepsRunning: async (run) => Boolean((await hooks.find(run.key))?.keepsRunning) }, agentWaitMs === undefined ? undefined : { waitMs: agentWaitMs, progressMs: agentWaitMs / 2, quickMs: agentWaitMs / 4 })
  const agents = startAgentServer(cacheDir(), agentTools, (message) => orca.log(message))

  // Claude Code waits for this answer: a Gradle or Maven call the plugin could run is refused, with the call to make instead.
  orca.hooks.on('agent.tool.before', async ({ workspaceId, tool, input }) => {
    const command = (input as { command?: unknown } | null)?.command
    if (!workspaceId || (tool !== 'Bash' && tool !== 'PowerShell') || typeof command !== 'string') return
    const reason = await agentTools.insteadOf(workspaceId, command)
    return reason ? { deny: reason } : undefined
  })

  /** Does it, then answers with the state. Panels in other windows are told too. */
  const debugging = async (task: Promise<void>): Promise<DebugState> => {
    await task
    return tellDebug()
  }
  orca.panels.handle('debug.state', () => debug.state())
  orca.panels.handle('debug.connection.save', (input) => debugging(debug.saveConnection(input)))
  orca.panels.handle('debug.connection.remove', ({ id }) => debugging(debug.removeConnection(id)))
  orca.panels.handle('debug.connect', ({ id }) => debugging(debug.connect(id)))
  orca.panels.handle('debug.disconnect', ({ id }) => debugging(debug.disconnect(id)))
  orca.panels.handle('debug.worktree', () => debugging(debug.useWorktree()))
  orca.panels.handle('debug.files', async ({ text }) => ({ paths: await debug.offer(text) }))
  orca.panels.handle('debug.file.open', ({ text }) => debugging(debug.openClass(text)))
  orca.panels.handle('debug.breakpoint.add', ({ text }) => debugging(debug.addBreakpoint(text)))
  orca.panels.handle('debug.breakpoint.set', ({ id, ...change }) => debugging(debug.setBreakpoint(id, change)))
  orca.panels.handle('debug.breakpoint.remove', ({ id }) => debugging(debug.removeBreakpoint(id)))
  orca.panels.handle('debug.breakpoint.open', ({ id }) => debugging(debug.openBreakpoint(id)))
  orca.panels.handle('debug.breakpoints.remove', () => debugging(debug.removeBreakpoints()))
  orca.panels.handle('debug.breakpoints.mute', ({ on }) => debugging(debug.muteBreakpoints(on)))
  orca.panels.handle('debug.select', ({ thread, frame }) => debugging(debug.select(thread, frame)))
  orca.panels.handle('debug.children', async (object) => ({ variables: await debug.children(object) }))
  orca.panels.handle('debug.resume', ({ thread }) => debugging(debug.resume(thread)))
  orca.panels.handle('debug.step', ({ thread, kind, seenIn }) => debugging(debug.step(thread, kind, seenIn)))
  orca.panels.handle('debug.skip', ({ thread }) => debugging(debug.skip(thread)))

  orca.panels.handle('code.open', (id) => debug.openedCode(id))
  orca.panels.handle('code.state', ({ root, path }) => debug.codeState(root, path))
  orca.panels.handle('code.hover', async ({ root, path, line, chain }) => {
    // Names only: a chain is read field by field, and nothing else is.
    const names = Array.isArray(chain) && chain.length <= MAX_CHAIN && chain.every((one) => typeof one === 'string' && /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(one))
    return { variable: names && Number.isInteger(line) ? await debug.hover(root, path, line, chain) : null }
  })
  orca.panels.handle('code.toggle', async ({ root, path, line }) => {
    await debug.toggleAt(root, path, line)
    await tellDebug()
    return debug.codeState(root, path)
  })
  orca.panels.handle('code.edit', async ({ root, path, line }) => {
    await openFile(root, path, line)
    return { ok: true as const }
  })

  // For who gives them keys in Orca's settings: no key comes with them, as Orca turns off both plugins when two have the same
  // one. Orca shows the text they answer with in its settings only, and of an error only that there was one.
  const command = (id: string, task: () => Promise<string | undefined>): void =>
    void orca.commands.register(id, () => task().catch((error) => (error instanceof Error ? error.message : String(error))))
  const moveCommand = (id: string, kind: DebugMove): void =>
    command(id, async () => {
      const thread = debug.currentThread()
      if (!thread) return 'The debugger has nothing paused.'
      await debugging(kind === 'resume' ? debug.resume(thread) : debug.step(thread, kind))
      return undefined
    })
  moveCommand('debug-step-over', 'over')
  moveCommand('debug-step-into', 'into')
  moveCommand('debug-step-out', 'out')
  moveCommand('debug-resume', 'resume')

  orca.panels.handle('hooks.save', async ({ key, before, after, always, keepsRunning, env, profiles, jvm, args }) => {
    const given = { before, after, always, keepsRunning, env, profiles, jvm, args }
    await hooks.set(key, scriptsRoot(key) === null ? given : scriptHooks(given))
    return publish()
  })

  orca.panels.handle('script.fix', async ({ key }) => {
    const run = await runs.find(key)
    if (!run || run.agent || outcomeOf(run) !== 'failure') return publish()
    let printed = ''
    try {
      const lines = run.closed ? output.get(run.id) : (await orca.host.call('terminal.read', { terminalId: run.terminalId, maxLines: LINES_READ })).lines
      printed = (lines && ownOutput(lines, await launcher.typedOf(run))) ?? ''
    } catch {
      // The prompt says so.
    }
    const { fixWith } = await readSettings(orca)
    try {
      const { terminalId } = await orca.host.call('agent.launch', { workspaceId: run.workspaceId, agent: fixWith, prompt: fixPrompt(run, printed, testReports.of(run)) })
      await focusQuietly(orca, terminalId)
    } catch (error) {
      orca.log(`starting ${fixWith} failed: ${String(error)}`)
      await orca.host.call('notifications.show', { title: `🤖 ${nameOf(run)}`, body: `${fixWith} could not be started: ${String(error)}` }).catch(() => undefined)
    }
    return publish()
  })

  /** A name for a typed line that becomes a saved command: the line itself, shortened, and told apart from the others. */
  const nameForLine = (line: string, taken: readonly string[]): string => {
    const MAX = 60
    const base = line.length > MAX ? `${line.slice(0, MAX - 1).trimEnd()}…` : line
    const used = new Set(taken.map((name) => name.toLowerCase()))
    for (let n = 1; ; n++) {
      const name = n === 1 ? base : `${base.slice(0, MAX - ` (${n})`.length)} (${n})`
      if (!used.has(name.toLowerCase())) return name
    }
  }

  // ☆ on a line typed to run once, by the person or an agent: it is saved as a command, pinned in the Frequent tab.
  orca.panels.handle('script.keep', async ({ key }) => {
    const run = await runs.find(key)
    if (!run?.line || savedId(run.script)) return publish()
    const own = commandsOf(await commands.list(), run.target.buildId, await workspaces.all())
    const saved = own.find((one) => one.line === run.line) ?? (await commands.save(run.target.buildId, { name: nameForLine(run.line, own.map((one) => one.name)), line: run.line }))
    await favorites.pin(scriptKey(saved.build, savedScript(saved.id)), true)
    await runs.becomes(run.id, savedScript(saved.id))
    return publish()
  })

  orca.panels.handle('script.dismiss', async ({ key }) => {
    const run = await runs.find(key)
    if (run?.closed) {
      output.delete(run.id)
      await runs.remove(key)
    }
    return publish()
  })

  orca.panels.handle('script.focus', async ({ key }) => {
    const run = await runs.find(key)
    if (run) await focusQuietly(orca, run.terminalId)
    return publish()
  })

  orca.panels.handle('script.pin', async ({ key, pinned }) => {
    await favorites.pin(key, pinned)
    return publish()
  })

  orca.panels.handle('usage.clear', async () => {
    await favorites.clearCounts()
    return publish()
  })

  orca.panels.handle('tasks.refresh', async ({ buildId }) => {
    const build = scanner.build(buildId)
    if (build.tool === 'gradle') queue.add([buildId], true)
    else if (!lists.isListing(buildId)) void askTool(build, await readSettings(orca)).then(() => tasksChanged(buildId))
    return { listing: true }
  })

  orca.panels.handle('tasks.load', async ({ buildIds, asked = false }) => {
    const settings = await readSettings(orca)
    const due: string[] = []
    for (const id of buildIds) if (await scanner.isDue(scanner.build(id), settings)) due.push(id)
    queue.add(due, asked)
    return { queued: due.length > 0 }
  })

  orca.panels.handle('tasks.automatic', async ({ buildId, on }) => {
    await manual.set(scanner.build(buildId).id, !on)
    lists.forgive(buildId)
    return { on }
  })

  orca.panels.handle('build.times', async () => {
    const { buildTimes, buildTimesDays: days } = await readSettings(orca)
    if (!buildTimes) return null
    await scanner.settled()
    const { all, current } = await workspaces.place()
    const buildPaths = current ? scanner.gradlePaths(current.path) : []
    if (!current || buildPaths.length === 0) return null
    const now = Date.now()
    const builds = await buildLogs.read(startOfDays(now, days))
    return sumBuildTimes({ builds, worktrees: all, current, buildPaths, now, days, isGone, ignoreCase: isWindows() })
  })

  orca.panels.handle('command.help', async ({ buildId, module, line, cursor }) => {
    const [{ usage }, worktrees] = await Promise.all([favorites.read(), workspaces.all()])
    return help.help(scanner.build(buildId), module, line, cursor, usage, worktrees)
  })

  /** A typed line as it is saved and run. */
  const readyLine = async ({ buildId, module, line }: LineInput): Promise<string> => {
    if (scriptsRoot(buildId) !== null) return cleanScript(line)
    const [{ alsoMake }, worktrees] = await Promise.all([readSettings(orca), workspaces.all()])
    return help.ready(scanner.build(buildId), module, line, worktrees, alsoMake)
  }

  orca.panels.handle('command.run', async ({ workspaceId, ...typed }) => {
    const line = await readyLine(typed)
    const { id, name, tool } = scanner.build(typed.buildId)
    return launcher.run({ ...launcher.jobOf({ workspaceId, projectPath: id, projectName: name, tool, script: line, target: { buildId: id, module: '' } }, line), line })
  })

  orca.panels.handle('command.save', async ({ id, name, ...typed }) => {
    const saved = await commands.save(typed.buildId, { id, name, line: await readyLine(typed) })
    // Named to be at hand: it shows in the Frequent tab until it is unpinned.
    if (!id) await favorites.pin(scriptKey(saved.build, savedScript(saved.id)), true)
    return publish()
  })

  orca.panels.handle('command.remove', async ({ id }) => {
    const removed = await commands.remove(id)
    if (removed) {
      await favorites.forget(scriptKey(removed.build, savedScript(id)))
      await hooks.forget(scriptKey(removed.build, savedScript(id)))
    }
    return publish()
  })
}

/** Orca waits up to 2 seconds for this before it stops the worker. */
export const deactivate = (): Promise<unknown> | undefined => close?.()

export default activateWith(createPanelOpener(), undefined, { openFile: createFileOpener(), openCode: createCodeOpener() })
