// Starts, stops and restarts runs, for the panel and for agents: the line that is typed into a run's terminal, with its
// hooks and options, and what has to happen before and after it. Which runs go on is known by services/runs.ts.
import type { OrcaWorkerApi } from 'orca/worker'
import { taskWords } from '../core/build'
import { buildCommand } from '../core/build-command'
import { savedId, shortLine, stepsOf } from '../core/command-line'
import { listenArgument } from '../core/debug'
import { hookCommands, scriptCommand, stopsGently, terminalLine, type Hooks } from '../core/hooks'
import { hasOptions, runSetup, type RunSetup } from '../core/run-options'
import type { TypedRun } from '../core/run-report'
import { isFinished, nameOf } from '../core/run-status'
import { scriptKey } from '../core/runner-state'
import { scriptsRoot } from '../core/scripts'
import { ownerOf } from '../core/sections'
import { isDirectory } from '../core/tool-run'
import type { RunEntry, RunInput, RunnerState } from '../core/types'
import type { Worktree } from '../core/worktrees'
import type { AgentJob } from './agent-tools'
import type { createCommands } from './commands'
import type { Debugger } from './debugger'
import type { ExitFiles } from './exit-files'
import type { createFavorites } from './favorites'
import { createInitScript } from './gradle-init'
import type { createHooks } from './hooks'
import type { Runs } from './runs'
import { programFor, type Scanner } from './scan'
import { readSettings, type Settings } from './settings'
import { closeTerminal, focusQuietly, type Workspaces } from './workspace'

/** How long ■ waits for the after command of a task it stopped with Ctrl+C, before it closes the terminal anyway. */
const AFTER_STOP_MS = 30_000

/** How often it looks whether that one ended. */
const STOP_CHECK_MS = 250

/** Every how many of these looks Orca is asked whether the terminal was closed by hand: that costs more than a file. */
const LOOKS_PER_TERMINAL_LIST = 8

/** What to start: a run without what only starting it gives. */
export type Job = Omit<
  RunEntry,
  'id' | 'terminalId' | 'command' | 'startedAt' | 'finishedAt' | 'exitCode' | 'step' | 'hooks' | 'hook' | 'skipped' | 'begunAt' | 'afterAt' | 'afterCode' | 'tests' | 'closed' | 'withOptions'
>

type Sources = {
  workspaces: Workspaces
  scanner: Scanner
  runs: Runs
  exits: ExitFiles
  hooks: ReturnType<typeof createHooks>
  commands: ReturnType<typeof createCommands>
  favorites: ReturnType<typeof createFavorites>
  debug: Debugger
  /** Answers with the state, and tells every open panel and the status bar. */
  publish: () => Promise<RunnerState>
}

export type Launcher = ReturnType<typeof createLauncher>

export const createLauncher = (orca: OrcaWorkerApi, { workspaces, scanner, runs, exits, hooks, commands, favorites, debug, publish }: Sources) => {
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
  const remember = async (id: string, command: string): Promise<void> => {
    const listed = new Set((await runs.list()).map((run) => run.id))
    for (const known of typedCommands.keys()) if (!listed.has(known)) typedCommands.delete(known)
    typedCommands.set(id, command)
  }
  const typedOf = async (run: RunEntry): Promise<TypedRun> => {
    const known = typedCommands.get(run.id)
    if (known) return { id: run.id, command: known, secret: Boolean(run.withOptions) }
    let secret = Boolean(run.withOptions)
    try {
      const around = await hooks.find(run.key)
      secret ||= hasOptions(around)
      return { id: run.id, command: commandFor(run, await readSettings(orca), undefined, setupOf(run, around).args), secret }
    } catch {
      return { id: run.id, command: run.command, secret }
    }
  }

  /**
   * What the options of a row give its run: variables for its terminal, and words for each step of its tool. In debug,
   * the JVM options tell each JVM to connect to the debugger, the way every other JVM option goes.
   */
  const setupOf = (job: Job, around: Hooks | undefined): RunSetup => {
    const build = scriptsRoot(job.target.buildId) === null ? scanner.build(job.target.buildId) : null
    const options = job.debug ? { ...around, jvm: [around?.jvm, listenArgument(job.debug)].filter(Boolean).join(' ') } : around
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

  /** Runs whose terminal is being opened: they are not listed yet, and their debugger listens already. */
  const opening = new Set<string>()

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
    let terminalId: string
    let setup: RunSetup
    try {
      setup = setupOf(job, around)
      const line = terminalLine(commandFor(job, settings, exits.stepPath(id), setup.args), {
        exitFile: exits.path(id), stepFile: exits.stepPath(id), root: await rootOf(job), shell: settings.shell, env: setup.env, ...(around ? { hooks: around } : {})
      })
      ;({ terminalId } = await orca.host.call('terminal.create', {
        workspaceId: job.workspaceId,
        title: `${job.title ?? (job.line ? shortLine(job.line, job.tool) : job.script)} · ${job.projectName}`,
        command: line
      }))
    } catch (error) {
      debug.unlisten(id)
      throw error
    }
    const now = Date.now()
    // Without the options: what a run keeps is shown to agents, and values may be secrets.
    const around_ = hookCommands(around)
    await runs.add({
      ...job, id, terminalId, command: commandFor(job, settings), startedAt: now, ...(around_ ? { hooks: around_ } : {}), ...(hasOptions(around) ? { withOptions: true as const } : {})
    })
    await remember(id, commandFor(job, settings, undefined, setup.args))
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

  /** Tasks being started or restarted: opening a terminal takes up to a second, and a double click must not open two. */
  const starting = new Map<string, Promise<void>>()

  /** Does it, unless the task is being started already. Answers whether it did. */
  const once = async (key: string, task: () => Promise<void>): Promise<boolean> => {
    if (starting.has(key)) return false
    const going = task().finally(() => starting.delete(key))
    starting.set(key, going)
    await going
    return true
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
    for (let [looks, until] = [1, Date.now() + AFTER_STOP_MS]; Date.now() < until; looks++) {
      await new Promise((resolve) => setTimeout(resolve, STOP_CHECK_MS))
      await (looks % LOOKS_PER_TERMINAL_LIST === 0 ? runs.refresh() : runs.check())
      const now = await runs.find(run.key)
      // Its terminal was closed by hand meanwhile.
      if (now?.id !== run.id) return
      if (isFinished(now)) break
    }
    const now = await runs.find(run.key)
    if (now?.id === run.id) await end(now)
  }

  /** Ends a run. One whose after command runs every time is stopped with Ctrl+C first, so that the command runs. */
  const stop = (run: RunEntry): Promise<void> => {
    if (isFinished(run) || !stopsGently(run.hooks)) return end(run)
    const going = stopping.get(run.id)
    if (going) return going
    const stopped = stopGently(run).finally(() => stopping.delete(run.id))
    stopping.set(run.id, stopped)
    return stopped
  }

  /** Ends a run and starts it again, with its command as it is now. Whose run it is does not change. */
  const restart = async (run: RunEntry, quiet = false): Promise<void> => {
    const {
      id: _id, terminalId: _terminalId, command: _command, startedAt: _startedAt, finishedAt: _finishedAt, exitCode: _exitCode, step: _step, hooks: _hooks, hook: _hook, skipped: _skipped,
      begunAt: _begunAt, afterAt: _afterAt, afterCode: _afterCode, tests: _tests, closed: _closed, withOptions: _withOptions, ...before
    } = run
    const job = await upToDate(before)
    // Throws when the line cannot be typed, such as after a change of its options: the run is not ended for that.
    commandFor(job, await readSettings(orca), undefined, setupOf(job, await hooks.find(job.key)).args)
    await stop(run)
    // Its port is free again for the run that takes its place.
    debug.unlisten(run.id)
    await start(job, quiet)
  }

  const jobOf = ({ workspaceId, projectPath, projectName, tool, target }: RunInput, script: string): Job => ({
    key: scriptKey(projectPath, script), workspaceId, projectPath, projectName, script, tool, target
  })

  return {
    jobOf,
    upToDate,
    typedOf,
    stop,
    /** Runs it, or goes to its terminal when it runs already. */
    run: async (job: Job): Promise<RunnerState> => {
      await once(job.key, async () => {
        const running = await startUnlessRunning(job)
        if (running) await focusQuietly(orca, running.terminalId)
      })
      return publish()
    },
    /** ⟳ in the panel: now the person started it. */
    restart: async (key: string): Promise<RunnerState> => {
      await once(key, async () => {
        const run = await runs.find(key)
        if (!run) return
        const { agent: _agent, ...own } = run
        await restart(own)
      })
      return publish()
    },

    /** Runs what an agent asked for. The person stays where they are. */
    launch: async ({ input, line }: AgentJob): Promise<{ run: RunEntry | undefined; already: boolean }> => {
      const job: Job = { ...jobOf(input, input.script), agent: true }
      const ready = line ? { ...job, line } : await upToDate(job)
      // Being started by a click right now counts as running, once it is listed.
      let already = true
      const going = starting.get(ready.key)
      if (going) await going.catch(() => undefined)
      else await once(ready.key, async () => void (already = (await startUnlessRunning(ready, true)) !== undefined))
      await publish()
      return { run: await runs.find(ready.key), already }
    },
    /** Restarts a run for an agent, and tells the person when it was theirs. Undefined when it is being started already. */
    restartForAgent: async (run: RunEntry): Promise<RunEntry | undefined> => {
      // One that ended is started anew, as run_task does: it is the agent's then.
      const done = await once(run.key, () => restart(isFinished(run) ? { ...run, agent: true } : run, true))
      await publish()
      if (!done) return undefined
      if (!run.agent && !isFinished(run) && (await readSettings(orca)).notify !== 'never') {
        await orca.host
          .call('notifications.show', { title: `🔄 ${nameOf(run)}`, body: 'An agent restarted it' })
          .catch((error) => orca.log(`notification for ${nameOf(run)} failed: ${String(error)}`))
      }
      return runs.find(run.key)
    },
    stopForAgent: async (run: RunEntry): Promise<void> => {
      await stop(run)
      await publish()
    },

    /** After a restart of the worker, the debugger listens again for the runs in debug, on their port: a JVM may still come. */
    listenAgain: async (): Promise<void> => {
      const worktrees = await workspaces.all().catch(() => [] as Worktree[])
      for (const run of await runs.list()) {
        const worktree = ownerOf(run, worktrees)
        if (!run.debug || isFinished(run) || !worktree) continue
        const port = await debug.listen(run.id, debugName(run), worktree, run.debug).catch(() => null)
        if (port !== run.debug) debug.unlisten(run.id)
      }
    },
    /** The debugger stops listening for runs that are gone, such as one whose terminal was closed. */
    forgetListeners: (list: readonly RunEntry[]): void => {
      for (const id of debug.listening()) if (!opening.has(id) && !list.some((run) => run.id === id && !isFinished(run))) debug.unlisten(id)
    }
  }
}
