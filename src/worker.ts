// The plugin's worker: answers the panel, scans the worktrees and starts tasks in terminals.
// What must survive a restart (runs, usage counts, pins, saved commands) lives in orca.storage.
import { tmpdir } from 'node:os'
import type { OrcaWorkerApi } from 'orca/worker'
import { taskWords, type BuildDef } from './core/build'
import { buildCommand, listCommand } from './core/build-command'
import { startOfDays, sumBuildTimes } from './core/build-times'
import { savedId, savedScript, shortLine, stepsOf } from './core/command-line'
import { listenArgument, type DebugState } from './core/debug'
import type { DebugMove } from './core/debug-keys'
import { trimForPanel } from './core/filter'
import { cleanScript, hookCommands, scriptCommand, scriptHooks, stopsGently, terminalLine, type Hooks } from './core/hooks'
import { runSetup, type RunSetup } from './core/run-options'
import { isFinished, nameOf, noticesOf, outcomeOf } from './core/run-status'
import { scriptKey } from './core/runner-state'
import { scriptsRoot } from './core/scripts'
import { buildSections, ownerOf } from './core/sections'
import { statusItem } from './core/status-item'
import { isDirectory, isWindows, quietIn } from './core/tool-run'
import type { LastRun, RunEntry, RunInput, RunnerState, ScanResult } from './core/types'
import { expandKey, type Worktree } from './core/worktrees'
import type { LineInput } from './protocol'
import { startAgentServer } from './services/agent-server'
import { createAgentTools, type AgentJob } from './services/agent-tools'
import { createBuildLogs } from './services/build-logs'
import { cacheDir } from './services/cache-dir'
import { createCell } from './services/cell'
import { createCommandHelp } from './services/command-help'
import { commandsOf, createCommands } from './services/commands'
import { createExitFiles } from './services/exit-files'
import { createFavorites } from './services/favorites'
import { createInitScript } from './services/gradle-init'
import { createHooks } from './services/hooks'
import { createDebugger } from './services/debugger'
import { createJavaFiles } from './services/java-files'
import { createListingQueue } from './services/listing-queue'
import { createManualBuilds } from './services/manual-builds'
import { createCodeOpener, createFileOpener, createPanelOpener } from './services/orca-cli'
import { createRuns, isRun } from './services/runs'
import { testResultsOf } from './services/test-reports'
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

/** How long ■ waits for the after command of a task it stopped with Ctrl+C, before it closes the terminal anyway. */
const AFTER_STOP_MS = 30_000

/** How often it looks whether that one ended. */
const STOP_CHECK_MS = 250

/** What to start: a run without what only starting it gives. */
type Job = Omit<RunEntry, 'id' | 'terminalId' | 'command' | 'startedAt' | 'finishedAt' | 'exitCode' | 'step' | 'hooks' | 'hook' | 'skipped' | 'begunAt' | 'afterAt' | 'afterCode' | 'tests' | 'closed'>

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
    manualBuilds: manual.read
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

  /** Runs whose terminal is being opened: they are not listed yet, and their debugger listens already. */
  const opening = new Set<string>()

  /** The debugger stops listening for runs that are gone, such as one whose terminal was closed. */
  const forgetListeners = (list: readonly RunEntry[]): void => {
    for (const id of debug.listening()) if (!opening.has(id) && !list.some((run) => run.id === id && !isFinished(run))) debug.unlisten(id)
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
    const results = testResultsOf(run)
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
    forgetListeners(list)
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
    orca.panels.post('runner.changed', state)
    return state
  }

  // Orca starts the worker with itself (it has a status bar item), so runs started before are followed
  // again even when the panel stays closed.
  void runs
    .refresh()
    .then(() => listenAgain())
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

  /**
   * The command line of a run, with the build and the settings of now: a restart follows a changed setting.
   * With a `stepFile`, a command of several steps saves there how many are done.
   */
  const commandFor = ({ target, script, line }: Job, settings: Settings, stepFile?: string, options: readonly string[] = []): string => {
    const root = scriptsRoot(target.buildId)
    if (root !== null) return scriptCommand(line ?? '', root, settings.shell)
    const build = scanner.build(target.buildId)
    const steps = line ? stepsOf(line) : [taskWords(build, target.module, script, settings.alsoMake)]
    return buildCommand(build.dir, programFor(build, settings), steps, settings.shell, [...settings[build.tool].args, ...options], stepFile)
  }

  const initScript = createInitScript()

  /**
   * What each run of this start of the worker typed, options included, so that an agent gets the output without the
   * values of the options. Never saved: after a restart, it is made again with the options of now.
   */
  const typedCommands = new Map<string, string>()
  const typedOf = async (run: RunEntry): Promise<string> => {
    const known = typedCommands.get(run.id)
    if (known) return known
    try {
      return commandFor(run, await readSettings(orca), undefined, setupOf(run, await hooks.find(run.key)).args)
    } catch {
      return run.command
    }
  }

  /**
   * What the options of a row give its run: variables for its terminal, and words for each step of its tool. In debug,
   * the JVM options tell each JVM to connect to the debugger, the way every other JVM option goes.
   */
  const setupOf = (job: Job, hooks: Hooks | undefined): RunSetup => {
    const build = scriptsRoot(job.target.buildId) === null ? scanner.build(job.target.buildId) : null
    const options = job.debug ? { ...hooks, jvm: [hooks?.jvm, listenArgument(job.debug)].filter(Boolean).join(' ') } : hooks
    return runSetup(options, job.tool, { initScript, ...(build?.tool === 'maven' ? { maven: build.jvm } : {}) })
  }

  /** The name of a run's apps in the Debug tab: a task of the whole build says which build, as its terminal does. */
  const debugName = (run: Job): string => (run.target.module ? nameOf(run) : `${nameOf(run)} · ${run.projectName}`)

  /** In debug, the debugger listens for the JVMs of the run before it starts: on the port it had, when that is free. */
  const listenFor = async (id: string, job: Job): Promise<Job> => {
    if (job.debug === undefined) return job
    const worktree = ownerOf(job, await workspaces.all())
    if (!worktree) throw new Error('Debugging needs the worktree of the task: open it in Orca first.')
    return { ...job, debug: await debug.listen(id, debugName(job), worktree, job.debug) }
  }

  /** The folder hooks run in: the worktree's. */
  const rootOf = async (job: Job): Promise<string> =>
    scriptsRoot(job.target.buildId) ?? ownerOf(job, await workspaces.all())?.path ?? scanner.rootOf(job.target.buildId) ?? scanner.build(job.target.buildId).dir

  /**
   * Opens a terminal running the task with its hooks of now, follows the run and counts it. Orca only goes there when it
   * is in the focused worktree, and never with `quiet`.
   */
  const start = async (asked: Job, quiet = false): Promise<void> => {
    const settings = await readSettings(orca)
    const around = await hooks.find(asked.key)
    const id = exits.create()
    opening.add(id)
    try {
      await startIn(id, asked, settings, around, quiet)
    } finally {
      opening.delete(id)
    }
  }

  const startIn = async (id: string, asked: Job, settings: Settings, around: Hooks | undefined, quiet: boolean): Promise<void> => {
    const job = await listenFor(id, asked)
    const setup = setupOf(job, around)
    const line = terminalLine(commandFor(job, settings, exits.stepPath(id), setup.args), {
      exitFile: exits.path(id), stepFile: exits.stepPath(id), root: await rootOf(job), shell: settings.shell, env: setup.env, ...(around ? { hooks: around } : {})
    })
    const { terminalId } = await orca.host
      .call('terminal.create', {
        workspaceId: job.workspaceId,
        title: `${job.title ?? (job.line ? shortLine(job.line, job.tool) : job.script)} · ${job.projectName}`,
        command: line
      })
      .catch((error) => {
        debug.unlisten(id)
        throw error
      })
    const now = Date.now()
    typedCommands.set(id, commandFor(job, settings, undefined, setup.args))
    // Without the options: what a run keeps is shown to agents, and values may be secrets.
    const commands = hookCommands(around)
    await runs.add({ ...job, id, terminalId, command: commandFor(job, settings), startedAt: now, ...(commands ? { hooks: commands } : {}) })
    // A command typed to run once is not remembered.
    if (!job.line || savedId(job.script)) await favorites.count(job.key, now)
    if (!quiet && (await workspaces.isHere(job).catch(() => true))) await focusQuietly(orca, terminalId)
  }

  /**
   * The job as it can start now: with its saved command as it is today; one deleted since it was started stays as it
   * was. Throws when the build is gone, which must be known before an earlier run is ended.
   */
  const upToDate = async (job: Job): Promise<Job> => {
    const root = scriptsRoot(job.target.buildId)
    if (root === null) scanner.build(job.target.buildId)
    else if (!isDirectory(root)) throw new Error(`The folder ${root} is gone.`)
    const id = savedId(job.script)
    const saved = id && (await commands.list()).find((one) => one.id === id)
    if (saved) return { ...job, title: saved.name, line: saved.line }
    if (id && !job.line) throw new Error('This command was deleted.')
    return job
  }

  /** After a restart of the worker, the debugger listens again for the runs in debug, on their port: a JVM may still come. */
  const listenAgain = async (): Promise<void> => {
    const worktrees = await workspaces.all().catch(() => [] as Worktree[])
    for (const run of await runs.list()) {
      const worktree = ownerOf(run, worktrees)
      if (!run.debug || isFinished(run) || !worktree) continue
      const port = await debug.listen(run.id, debugName(run), worktree, run.debug).catch(() => null)
      if (port !== run.debug) debug.unlisten(run.id)
    }
  }

  /** Tasks being started or restarted: opening a terminal takes up to a second, and a double click must not open two. */
  const starting = new Set<string>()

  const once = async (key: string, task: () => Promise<void>): Promise<RunnerState> => {
    if (!starting.has(key)) {
      starting.add(key)
      try {
        await task()
      } finally {
        starting.delete(key)
      }
    }
    return publish()
  }

  /** Runs it, unless it runs already: answers with that run then. */
  const startUnlessRunning = async (job: Job, quiet = false): Promise<RunEntry | undefined> => {
    await runs.refresh()
    const previous = await runs.find(job.key)
    if (previous && !isFinished(previous)) return previous
    // Finished: run it again in a fresh terminal, replacing the old one.
    if (previous) await closeTerminal(orca, previous)
    await start(job, quiet)
    return undefined
  }

  /** Runs it, or goes to its terminal when it runs already. */
  const run = (job: Job): Promise<RunnerState> =>
    once(job.key, async () => {
      const running = await startUnlessRunning(job)
      if (running) await focusQuietly(orca, running.terminalId)
    })

  const jobOf = ({ workspaceId, projectPath, projectName, tool, target }: RunInput, script: string): Job => ({
    key: scriptKey(projectPath, script), workspaceId, projectPath, projectName, script, tool, target
  })

  /** Runs what an agent asked for. The person stays where they are. */
  const launch = async ({ input, line }: AgentJob): Promise<{ run: RunEntry | undefined; already: boolean }> => {
    const job: Job = { ...jobOf(input, input.script), agent: true }
    const ready = line ? { ...job, line } : await upToDate(job)
    // Being started by a click right now counts as running.
    let already = true
    await once(ready.key, async () => {
      already = (await startUnlessRunning(ready, true)) !== undefined
    })
    return { run: await runs.find(ready.key), already }
  }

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
    const job = await upToDate(jobOf(input, script))
    return run(inDebug ? { ...job, debug: 0 } : job)
  })

  /** Ends a run and closes its terminal. Throws, with the run still listed, when Orca leaves it open. */
  const end = async (run: RunEntry): Promise<void> => {
    // Out of the list first: what the dying command saves must not be reported.
    await runs.remove(run.key)
    if (await closeTerminal(orca, run)) return
    await runs.add(run)
    throw new Error(`Orca did not let the plugin close the terminal of ${nameOf(run)}. Go to that terminal to stop it.`)
  }

  /** Runs being stopped with Ctrl+C, until their terminal is closed: a second Ctrl+C would stop their after command too. */
  const stopping = new Map<string, Promise<void>>()

  /** Types Ctrl+C, then closes the terminal once the after command ended, or after AFTER_STOP_MS. */
  const stopGently = async (run: RunEntry): Promise<void> => {
    // Already in its after command: Ctrl+C would only stop that.
    if (run.hook !== 'after') {
      const { accepted } = await orca.host.call('terminal.sendText', { terminalId: run.terminalId, text: '\x03' }).catch(() => ({ accepted: false }))
      if (!accepted) return end(run)
    }
    for (const until = Date.now() + AFTER_STOP_MS; Date.now() < until; ) {
      await new Promise((resolve) => setTimeout(resolve, STOP_CHECK_MS))
      await runs.refresh()
      const now = await runs.find(run.key)
      // Its terminal was closed by hand meanwhile.
      if (now?.id !== run.id) return
      if (isFinished(now)) break
    }
    const now = await runs.find(run.key)
    if (now?.id === run.id) await end(now)
  }

  /** Ends a run. One whose after command runs every time is stopped with Ctrl+C first, so that the command runs. */
  const halt = (run: RunEntry): Promise<void> => {
    if (isFinished(run) || !stopsGently(run.hooks)) return end(run)
    const going = stopping.get(run.id)
    if (going) return going
    const stopped = stopGently(run).finally(() => stopping.delete(run.id))
    stopping.set(run.id, stopped)
    return stopped
  }

  orca.panels.handle('script.stop', async ({ key }) => {
    const run = await runs.find(key)
    if (run && stopsGently(run.hooks) && !isFinished(run)) {
      // Its row shows the after command meanwhile.
      void halt(run)
        .catch((error) => orca.log(`stopping ${nameOf(run)} failed: ${String(error)}`))
        .finally(() => void publish().catch((error) => orca.log(`telling the panel failed: ${String(error)}`)))
    } else if (run) await end(run)
    return publish()
  })

  /** Ends a run and starts it again, with its command as it is now. Whose run it is does not change. */
  const restart = async (run: RunEntry, quiet = false): Promise<void> => {
    const { id: _id, terminalId: _terminalId, command: _command, startedAt: _startedAt, finishedAt: _finishedAt, exitCode: _exitCode, step: _step, hooks: _hooks, hook: _hook, skipped: _skipped, begunAt: _begunAt, afterAt: _afterAt, afterCode: _afterCode, tests: _tests, closed: _closed, ...before } = run
    const job = await upToDate(before)
    await halt(run)
    // Its port is free again for the run that takes its place.
    debug.unlisten(run.id)
    await start(job, quiet)
  }

  orca.panels.handle('script.restart', ({ key }) =>
    once(key, async () => {
      const run = await runs.find(key)
      if (!run) return
      // Now the person started it.
      const { agent: _agent, ...own } = run
      await restart(own)
    })
  )

  /** Restarts a run for an agent, and tells the person when it was theirs. Undefined when it is being started already. */
  const restartForAgent = async (run: RunEntry): Promise<RunEntry | undefined> => {
    let done = false
    await once(run.key, async () => {
      // One that ended is started anew, as run_task does: it is the agent's then.
      await restart(isFinished(run) ? { ...run, agent: true } : run, true)
      done = true
    })
    if (!done) return undefined
    if (!run.agent && !isFinished(run) && (await readSettings(orca)).notify !== 'never') {
      await orca.host
        .call('notifications.show', { title: `🔄 ${nameOf(run)}`, body: 'An agent restarted it' })
        .catch((error) => orca.log(`notification for ${nameOf(run)} failed: ${String(error)}`))
    }
    return runs.find(run.key)
  }

  const stopForAgent = async (run: RunEntry): Promise<void> => {
    await halt(run)
    await publish()
  }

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
  const agentTools = createAgentTools(orca, { workspaces, scanner, help, runs, launch, restart: restartForAgent, stop: stopForAgent, typed: typedOf, kept: (run) => output.get(run.id), listings: agentListings, keepsRunning: async (run) => Boolean((await hooks.find(run.key))?.keepsRunning) }, agentWaitMs === undefined ? undefined : { waitMs: agentWaitMs, progressMs: agentWaitMs / 2, quickMs: agentWaitMs / 4 })
  const agents = startAgentServer(cacheDir(), agentTools, (message) => orca.log(message))

  // Claude Code waits for this answer: a Gradle or Maven call the plugin could run is refused, with the call to make instead.
  orca.hooks.on('agent.tool.before', async ({ workspaceId, tool, input }) => {
    const command = (input as { command?: unknown } | null)?.command
    if (!workspaceId || (tool !== 'Bash' && tool !== 'PowerShell') || typeof command !== 'string') return
    const reason = await agentTools.insteadOf(workspaceId, command)
    return reason ? { deny: reason } : undefined
  })

  const tellDebug = async (): Promise<DebugState> => {
    const state = await debug.state()
    orca.panels.post('debug.changed', state)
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
      printed = lines ? ownOutput(lines, { id: run.id, command: await typedOf(run) }) : ''
    } catch {
      // The prompt says so.
    }
    const { fixWith } = await readSettings(orca)
    try {
      const { terminalId } = await orca.host.call('agent.launch', { workspaceId: run.workspaceId, agent: fixWith, prompt: fixPrompt(run, printed, testResultsOf(run)) })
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
    return run({ ...jobOf({ workspaceId, projectPath: id, projectName: name, tool, script: line, target: { buildId: id, module: '' } }, line), line })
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
