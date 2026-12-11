// The plugin's worker: answers the panel, scans the worktrees and starts tasks in terminals.
// What must survive a restart (runs, usage counts, pins, saved commands) lives in orca.storage.
import { tmpdir } from 'node:os'
import type { OrcaWorkerApi } from 'orca/worker'
import { taskWords, type BuildDef } from './core/build'
import { buildCommand, listCommand } from './core/build-command'
import { startOfDays, sumBuildTimes } from './core/build-times'
import { savedId, savedScript, shortLine, stepsOf } from './core/command-line'
import { trimForPanel } from './core/filter'
import { finishNotice, isFinished, nameOf, withExitFile } from './core/run-status'
import { scriptKey } from './core/runner-state'
import { buildSections } from './core/sections'
import { statusItem } from './core/status-item'
import { isDirectory, isWindows, quietIn } from './core/tool-run'
import type { LastRun, RunEntry, RunInput, RunnerState, ScanResult } from './core/types'
import { expandKey, type Worktree } from './core/worktrees'
import type { LineInput } from './protocol'
import { createBuildLogs } from './services/build-logs'
import { cacheDir } from './services/cache-dir'
import { createCell } from './services/cell'
import { createCommandHelp } from './services/command-help'
import { commandsOf, createCommands } from './services/commands'
import { createExitFiles } from './services/exit-files'
import { createFavorites } from './services/favorites'
import { createListingQueue } from './services/listing-queue'
import { createManualBuilds } from './services/manual-builds'
import { createPanelOpener } from './services/orca-cli'
import { createRuns, isRun } from './services/runs'
import { createScanner, programFor, type CommandsOf } from './services/scan'
import { readSettings, type Settings } from './services/settings'
import { createTaskLists } from './services/task-lists'
import { closeTerminal, createWorkspaces, focusQuietly } from './services/workspace'

/** Runs that ended longer ago than this were missed while Orca was closed: they get no notification. */
const FRESH_MS = 30_000

/** A panel that loads this soon after a click on the status bar was opened by it. */
const CLICK_MS = 20_000

/** Build files must be still for this long before Gradle is asked about them without a click. */
const SETTLE_MS = 5000

/** What to start: a run without what only starting it gives. */
type Job = Omit<RunEntry, 'id' | 'terminalId' | 'command' | 'startedAt' | 'finishedAt' | 'exitCode' | 'step'>

/** Whether a folder was deleted. A copy of the project in the temp folder, as agents make, was no worktree. */
const isGone = (dir: string): boolean =>
  !isDirectory(dir) && !dir.toLowerCase().startsWith(`${tmpdir().replace(/\\/g, '/').toLowerCase()}/`)

let close: (() => Promise<unknown>) | undefined

/** `openPanel` shows the plugin's panel in Orca's sidebar. */
export const activateWith = (openPanel: () => Promise<void>) => (orca: OrcaWorkerApi): void => {
  const workspaces = createWorkspaces(orca)
  const favorites = createFavorites(orca, workspaces.all)
  const commands = createCommands(orca, workspaces.all)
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

  const notify = async (ended: RunEntry[]): Promise<void> => {
    const { notify: when } = await readSettings(orca)
    for (const run of ended) {
      const notice = Date.now() - (run.finishedAt ?? 0) < FRESH_MS ? finishNotice(run, when) : null
      if (!notice) continue
      try {
        const { delivered } = await orca.host.call('notifications.show', notice)
        if (!delivered) orca.log(`the system refused the notification for ${nameOf(run)}`)
      } catch (error) {
        orca.log(`notification for ${nameOf(run)} failed: ${String(error)}`)
      }
    }
  }

  const runs = createRuns(orca, exits, {
    finished: (ended) => {
      const newest = ended.reduce((a, b) => ((b.finishedAt ?? 0) > (a.finishedAt ?? 0) ? b : a))
      // At once, so that the status bar update that follows shows it.
      void last.update(() => newest).catch((error) => orca.log(`saving the last run failed: ${String(error)}`))
      void notify(ended).catch((error) => orca.log(`notification failed: ${String(error)}`))
    },
    changed: () => void publish().catch((error) => orca.log(`telling the panel failed: ${String(error)}`))
  })
  close = async () => {
    queue.close()
    return Promise.all([runs.close(), favorites.flush(), commands.flush(), last.flush(), manual.flush()])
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
    const sections = buildSections({
      worktrees: all, current, runs: list, pins, usage, limit: settings.frequentLimit, nodesOf: ({ path }) => scanner.nodesOf(path, settings, saved)
    })
    return { runs: list, pins: pins.flatMap((key) => expandKey(key, all)), sections }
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
  const commandFor = ({ target, script, line }: Job, settings: Settings, stepFile?: string): string => {
    const build = scanner.build(target.buildId)
    const steps = line ? stepsOf(line) : [taskWords(build, target.module, script, settings.alsoMake)]
    return buildCommand(build.dir, programFor(build, settings), steps, settings.shell, settings[build.tool].args, stepFile)
  }

  /** Opens a terminal running the task, follows the run and counts it. Orca only goes there when it is in the focused worktree. */
  const start = async (job: Job): Promise<void> => {
    const settings = await readSettings(orca)
    const id = exits.create()
    const { terminalId } = await orca.host.call('terminal.create', {
      workspaceId: job.workspaceId,
      title: `${job.title ?? (job.line ? shortLine(job.line, job.tool) : job.script)} · ${job.projectName}`,
      command: withExitFile(commandFor(job, settings, exits.stepPath(id)), exits.path(id), settings.shell)
    })
    const now = Date.now()
    await runs.add({ ...job, id, terminalId, command: commandFor(job, settings), startedAt: now })
    // A command typed to run once is not remembered.
    if (!job.line || savedId(job.script)) await favorites.count(job.key, now)
    if (await workspaces.isHere(job).catch(() => true)) await focusQuietly(orca, terminalId)
  }

  /**
   * The job as it can start now: with its saved command as it is today; one deleted since it was started stays as it
   * was. Throws when the build is gone, which must be known before an earlier run is ended.
   */
  const upToDate = async (job: Job): Promise<Job> => {
    scanner.build(job.target.buildId)
    const id = savedId(job.script)
    const saved = id && (await commands.list()).find((one) => one.id === id)
    if (saved) return { ...job, title: saved.name, line: saved.line }
    if (id && !job.line) throw new Error('This command was deleted.')
    return job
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

  /** Runs it, or goes to its terminal when it runs already. */
  const run = (job: Job): Promise<RunnerState> =>
    once(job.key, async () => {
      await runs.refresh()
      const previous = await runs.find(job.key)
      if (previous && !isFinished(previous)) return focusQuietly(orca, previous.terminalId)
      // Finished: run it again in a fresh terminal, replacing the old one.
      if (previous) await closeTerminal(orca, previous)
      await start(job)
    })

  const jobOf = ({ workspaceId, projectPath, projectName, tool, target }: RunInput, script: string): Job => ({
    key: scriptKey(projectPath, script), workspaceId, projectPath, projectName, script, tool, target
  })

  // A click on the status bar item, or "Show frequent tasks" in Orca's command palette.
  let clickedAt = 0
  orca.commands.register('show-frequent', async () => {
    clickedAt = Date.now()
    orca.panels.post('panel.show', { tab: 'frequent' })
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

  orca.panels.handle('panel.tab', async () => ({ tab: Date.now() - clickedAt < CLICK_MS ? ('frequent' as const) : null }))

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

  orca.panels.handle('script.run', async (input) => {
    const script = input.script.trim()
    return script ? run(await upToDate(jobOf(input, script))) : publish()
  })

  /** Ends a run and closes its terminal. Throws, with the run still listed, when Orca leaves it open. */
  const end = async (run: RunEntry): Promise<void> => {
    // Out of the list first: what the dying command saves must not be reported.
    await runs.remove(run.key)
    if (await closeTerminal(orca, run)) return
    await runs.add(run)
    throw new Error(`Orca did not let the plugin close the terminal of ${nameOf(run)}. Go to that terminal to stop it.`)
  }

  orca.panels.handle('script.stop', async ({ key }) => {
    const run = await runs.find(key)
    if (run) await end(run)
    return publish()
  })

  orca.panels.handle('script.restart', ({ key }) =>
    once(key, async () => {
      const run = await runs.find(key)
      if (!run) return
      const { id: _id, terminalId: _terminalId, command: _command, startedAt: _startedAt, finishedAt: _finishedAt, exitCode: _exitCode, step: _step, ...before } = run
      const job = await upToDate(before)
      await end(run)
      await start(job)
    })
  )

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
    if (removed) await favorites.forget(scriptKey(removed.build, savedScript(id)))
    return publish()
  })
}

/** Orca waits up to 2 seconds for this before it stops the worker. */
export const deactivate = (): Promise<unknown> | undefined => close?.()

export default activateWith(createPanelOpener())
