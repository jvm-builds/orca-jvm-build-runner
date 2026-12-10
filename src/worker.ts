// The plugin's worker: answers the panel, scans the worktrees and starts scripts in terminals.
// What must survive a restart (runs, usage counts, pins, saved commands) lives in orca.storage.
import { tmpdir } from 'node:os'
import type { OrcaWorkerApi } from 'orca/worker'
import { asksFirst } from './core/ask'
import { startOfDays, sumBuildTimes } from './core/build-times'
import { savedId, savedScript, shortLine, stepsOf, tasksIn } from './core/command-line'
import { trimForPanel } from './core/filter'
import { buildNodeId, gradleArgs } from './core/gradle'
import { isDirectory, isWindows } from './core/gradle-runner'
import { argQuote, buildGradleCommand, buildTerminalCommand, gradleTasksCommand } from './core/package-manager'
import { finishNotice, isFinished, nameOf, withExitFile } from './core/run-status'
import { scriptKey } from './core/runner-state'
import { buildSections } from './core/sections'
import { statusItem } from './core/status-item'
import type { LastRun, RunAnswer, RunEntry, RunInput, RunnerState, ScanResult } from './core/types'
import { expandKey, type Worktree } from './core/worktrees'
import { createBuildLogs } from './services/build-logs'
import { cacheDir } from './services/cache-dir'
import { createCell } from './services/cell'
import { createCommandHelp } from './services/command-help'
import { commandsOf, createCommands } from './services/commands'
import { createExitFiles, isRunId } from './services/exit-files'
import { createFavorites } from './services/favorites'
import { createTaskLists } from './services/gradle-tasks'
import { createPanelOpener } from './services/orca-cli'
import { createRuns } from './services/runs'
import { createScanner, programFor, type CommandsOf } from './services/scan'
import { readSettings, type Settings } from './services/settings'
import { closeTerminal, createWorkspaces, focusQuietly } from './services/workspace'

/** Runs that ended longer ago than this were missed while Orca was closed: they get no notification. */
const FRESH_MS = 30_000

/** A panel that loads this soon after a click on the status bar was opened by it. */
const CLICK_MS = 20_000

/** What to start: a run without what only starting it gives. */
type RunTarget = Omit<RunEntry, 'id' | 'terminalId' | 'command' | 'startedAt' | 'finishedAt' | 'exitCode' | 'step'>

/** The tasks or the script a run starts, as the setting "Ask before running" names them. */
const tasksOf = ({ tool, script, line }: RunTarget): string[] => (line ? tasksIn(line) : tool === 'gradle' ? tasksIn(script) : [script])

/** Whether a folder was deleted. A copy of the project in the temp folder, as agents make, was no worktree. */
const isGone = (dir: string): boolean =>
  !isDirectory(dir) && !dir.toLowerCase().startsWith(`${tmpdir().replace(/\\/g, '/').toLowerCase()}/`)

let close: (() => Promise<unknown>) | undefined

/** `openPanel` shows the plugin's panel in Orca's sidebar. */
export const activateWith = (openPanel: () => Promise<void>) => (orca: OrcaWorkerApi): void => {
  const workspaces = createWorkspaces(orca)
  const favorites = createFavorites(orca, workspaces.all)
  const commands = createCommands(orca, workspaces.all)
  const last = createCell<LastRun | null>(orca, 'lastRun', (raw) => (isRunId((raw as LastRun | null)?.id) ? (raw as LastRun) : null))
  const exits = createExitFiles(cacheDir())
  const lists = createTaskLists(orca, cacheDir(), (buildId) => orca.panels.post('gradle.changed', { buildId }))
  const help = createCommandHelp(lists)
  const buildLogs = createBuildLogs()
  const savedCommands = async (): Promise<CommandsOf> => {
    const [saved, worktrees] = await Promise.all([commands.list(), workspaces.all()])
    return (buildDir) => commandsOf(saved, buildDir, worktrees)
  }
  const scanner = createScanner(orca, workspaces, lists, savedCommands)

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
  close = async () => Promise.all([runs.close(), favorites.flush(), commands.flush(), last.flush()])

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
    void publish().catch((error) => orca.log(`applying the settings failed: ${String(error)}`))
  })
  void dropStoredTaskLists(orca).catch((error) => orca.log(`cleaning the storage failed: ${String(error)}`))

  /**
   * The command line of a run, with the settings of now: a restart follows a changed setting. With a
   * `stepFile`, a command of several steps saves there how many are done.
   */
  const commandFor = ({ tool, gradle, projectPath, script, line }: RunTarget, settings: Settings, stepFile?: string): string => {
    if (gradle) {
      const quote = argQuote(settings.shell)
      // Every word of a typed line is quoted: the shell has no part in it but running the steps in turn.
      const steps = line ? stepsOf(line).map((step) => step.map(quote).join(' ')) : [gradleArgs(gradle.taskPrefix, script, quote)]
      return buildGradleCommand(gradle.buildId, programFor(gradle.wrapperDir, settings), steps, settings.shell, settings.extraArgs, stepFile)
    }
    if (tool === 'gradle') throw new Error(`No Gradle build found for ${script}. Refresh the panel.`)
    return buildTerminalCommand(projectPath, tool, script, settings.shell)
  }

  /** Opens a terminal running the script, follows the run and counts it. Orca only goes there when it is in the focused worktree. */
  const start = async (target: RunTarget): Promise<void> => {
    const settings = await readSettings(orca)
    const id = exits.create()
    const { terminalId } = await orca.host.call('terminal.create', {
      workspaceId: target.workspaceId,
      title: `${target.title ?? (target.line ? shortLine(target.line) : target.script)} · ${target.projectName}`,
      command: withExitFile(commandFor(target, settings, exits.stepPath(id)), exits.path(id), settings.shell)
    })
    const now = Date.now()
    await runs.add({ ...target, id, terminalId, command: commandFor(target, settings), startedAt: now })
    // A command typed to run once is not remembered.
    if (!target.line || savedId(target.script)) await favorites.count(target.key, now)
    if (await workspaces.isHere(target).catch(() => true)) await focusQuietly(orca, terminalId)
  }

  /** A saved command runs as it is now; one deleted since it was started, as it was then. */
  const upToDate = async (target: RunTarget): Promise<RunTarget> => {
    const id = savedId(target.script)
    const saved = id && (await commands.list()).find((one) => one.id === id)
    if (saved) return { ...target, title: saved.name, line: saved.line }
    if (id && !target.line) throw new Error('This command was deleted.')
    return target
  }

  const mustAsk = async (target: RunTarget): Promise<boolean> => asksFirst((await readSettings(orca)).ask, tasksOf(target))

  /** Scripts being started or restarted: opening a terminal takes up to a second, and a double click must not open two. */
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

  /** Runs it, or goes to its terminal when it runs already. `sure`: the person confirmed. */
  const run = async (target: RunTarget, sure = false): Promise<RunAnswer> => {
    let ask = false
    const state = await once(target.key, async () => {
      await runs.refresh()
      const previous = await runs.find(target.key)
      if (previous && !isFinished(previous)) return focusQuietly(orca, previous.terminalId)
      ask = !sure && (await mustAsk(target))
      if (ask) return
      // Finished: run it again in a fresh terminal, replacing the old one.
      if (previous) await closeTerminal(orca, previous)
      await start(target)
    })
    return ask ? { ...state, ask } : state
  }

  const targetOf = ({ workspaceId, projectPath, projectName, packageManager, gradle }: RunInput, script: string): RunTarget => {
    const target = { key: scriptKey(projectPath, script), workspaceId, projectPath, projectName, script, tool: packageManager }
    return gradle ? { ...target, gradle: { ...gradle, wrapperDir: scanner.build(gradle.buildId).wrapperDir } } : target
  }

  // A click on the status bar item, or "Show frequent scripts" in Orca's command palette.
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
    const trimmed = trimForPanel(projects, view ?? {})
    return { ...scan, projects: trimmed.projects, ...(trimmed.truncated ? { truncated: true } : {}) }
  })

  orca.panels.handle('runner.state', async () => {
    await runs.refresh()
    return readState()
  })

  orca.panels.handle('script.run', async (input) => {
    const script = input.script.trim()
    return script ? run(await upToDate(targetOf(input, script)), input.sure) : publish()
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

  orca.panels.handle('script.restart', async ({ key, sure = false }): Promise<RunAnswer> => {
    let ask = false
    const state = await once(key, async () => {
      const run = await runs.find(key)
      if (!run) return
      const { id: _id, terminalId: _terminalId, command: _command, startedAt: _startedAt, finishedAt: _finishedAt, exitCode: _exitCode, step: _step, ...before } = run
      const target = await upToDate(before)
      ask = !sure && (await mustAsk(target))
      if (ask) return
      await end(run)
      await start(target)
    })
    return ask ? { ...state, ask } : state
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

  orca.panels.handle('gradle.refresh', async ({ buildId }) => {
    const build = scanner.build(buildId)
    const settings = await readSettings(orca)
    lists.request(build, gradleTasksCommand(programFor(build.wrapperDir, settings), isWindows(), settings.extraArgs))
    return { listing: true }
  })

  orca.panels.handle('build.times', async () => {
    const { buildTimes, buildTimesDays: days } = await readSettings(orca)
    if (!buildTimes) return null
    await scanner.settled()
    const { all, current } = await workspaces.place()
    if (!current) return null
    const now = Date.now()
    const builds = await buildLogs.read(startOfDays(now, days))
    return sumBuildTimes({ builds, worktrees: all, current, buildPaths: scanner.buildPaths(current.path), now, days, isGone, ignoreCase: isWindows() })
  })

  orca.panels.handle('command.help', async ({ buildId, module, line, cursor }) => {
    const [{ usage }, worktrees] = await Promise.all([favorites.read(), workspaces.all()])
    return help.help(scanner.build(buildId), module, line, cursor, usage, worktrees)
  })

  orca.panels.handle('command.run', async ({ workspaceId, buildId, module, line, sure }) => {
    const build = scanner.build(buildId)
    const ready = help.ready(build, module, line, await workspaces.all())
    const input: RunInput = { workspaceId, projectPath: buildNodeId(buildId), projectName: build.name, packageManager: 'gradle', script: ready, gradle: { buildId, taskPrefix: '' } }
    return run({ ...targetOf(input, ready), line: ready }, sure)
  })

  orca.panels.handle('command.save', async ({ buildId, module, id, name, line }) => {
    const saved = await commands.save(buildId, { id, name, line: help.ready(scanner.build(buildId), module, line, await workspaces.all()) })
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

/** Versions before 0.5 kept task lists in orca.storage: megabytes that saving a single pin wrote again. */
const dropStoredTaskLists = async (orca: OrcaWorkerApi): Promise<void> => {
  for (const key of await orca.storage.keys()) if (key.startsWith('gradleTasks:')) await orca.storage.delete(key)
}

/** Orca waits up to 2 seconds for this before it stops the worker. */
export const deactivate = (): Promise<unknown> | undefined => close?.()

export default activateWith(createPanelOpener())
