// The tools agents get: they see what the panel shows of their worktree, and start runs that show there like any other.
import type { OrcaWorkerApi } from 'orca/worker'
import type { Tool, ToolAnswer, ToolServer } from '../core/mcp'
import { shellSign } from '../core/command-line'
import { isDone, LINES_READ, outputOf, reportOf } from '../core/run-report'
import { buildLabel, closestTo, namedExactly, plain, runnablesOf, runnableText, type Runnable } from '../core/runnables'
import { isFinished, nameOf } from '../core/run-status'
import { scriptKey } from '../core/runner-state'
import { SCRIPTS_NAME, scriptsId } from '../core/scripts'
import { ownerOf } from '../core/sections'
import type { RunEntry, RunInput } from '../core/types'
import type { Worktree } from '../core/worktrees'
import type { CommandHelper } from './command-help'
import type { Runs } from './runs'
import type { Scanner } from './scan'
import { readSettings, type Settings } from './settings'
import type { Workspaces } from './workspace'

/** How long a call waits for a run to end. Some agents give up on a tool after a minute. */
const WAIT_MS = 45_000
const CHECK_MS = 250

const MAX_LISTED = 40
const MAX_CLOSEST = 8

const VERSION = '1'

const INSTRUCTIONS =
  'Runs, restarts and stops the Gradle and Maven tasks of this project, and the commands and scripts the person saved under a name of their own, such as "Deploy shop" or "Start server". ' +
  'When the person asks which tasks there are, or to run, build, test, deploy, start, stop or reset something, look for it here with list_tasks before you type gradlew or mvnw in a shell or search the repository for a script: ' +
  'their own commands are only known here, and they see these runs in their Orca panel.'

const BUILD = { type: 'string', description: `The folder of the build, as list_tasks gives it, or "${SCRIPTS_NAME}" for a script. Only needed when several have the name.` } as const

const TOOLS: readonly Tool[] = [
  {
    name: 'list_tasks',
    description:
      'Lists what can be run in this project: the commands and scripts the person saved under a name, then Gradle and Maven tasks. ' +
      'Give the words of the person as the query: "deploy shop" finds the saved command "Deploy shop and restart the server". If several fit, ask the person which one.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Words to look for. Leave it out to see the saved commands and the tasks of the whole build.' } }
    }
  },
  {
    name: 'run_task',
    description:
      'Runs a saved command, a script or tasks in a terminal of its own that the person sees, and answers with how it ended and the end of its output. ' +
      `After ${WAIT_MS / 1000} seconds it answers "still running": ask task_status then, never run it again. A name that does not exist starts nothing. ` +
      'For several in a row that depend on each other, run the next one once the one before succeeded. Tell the person the full name of what you started.',
    inputSchema: {
      type: 'object',
      properties: {
        task: {
          type: 'string',
          description:
            'The exact name from list_tasks, alone and without arguments for a saved command or a script. Or a line of tasks with their options, with && between steps: ":app:clean && :app:test --tests PriceTest". No other shell commands.'
        },
        build: BUILD
      },
      required: ['task']
    }
  },
  {
    name: 'restart_task',
    description:
      'Ends a run and starts it again with the same command, such as a server that has to take new code, or a saved command that is still running. ' +
      'Answers like run_task. It can be a run of the person, who is then told: only do it when what they asked for needs it.',
    inputSchema: {
      type: 'object',
      properties: { task: { type: 'string', description: 'The name that was run. task_status lists the runs.' }, build: BUILD },
      required: ['task']
    }
  },
  {
    name: 'stop_task',
    description: 'Stops a run that an agent started, and closes its terminal. Those of the person are theirs to stop.',
    inputSchema: {
      type: 'object',
      properties: { task: { type: 'string', description: 'The name that was run. task_status lists the runs.' }, build: BUILD },
      required: ['task']
    }
  },
  {
    name: 'task_status',
    description: `How a run goes or how it ended, with the end of its output. Waits up to ${WAIT_MS / 1000} seconds for one that still runs. It starts nothing.`,
    inputSchema: {
      type: 'object',
      properties: { task: { type: 'string', description: 'The name that was run. Leave it out for every run of this project.' } }
    }
  }
]

const OFF = 'The person has turned this off. They can turn on "Agents: Let agents run tasks" in Orca, Settings → Plugins → JVM Build Runner.'

/** What to start: a row of the panel, or a typed line of the build of `input`. */
export type AgentJob = { input: RunInput; line?: string }

type Sources = {
  workspaces: Workspaces
  scanner: Scanner
  help: CommandHelper
  runs: Runs
  /** Starts it without going to its terminal, unless it runs already. Answers with its run either way. */
  launch: (job: AgentJob) => Promise<{ run: RunEntry | undefined; already: boolean }>
  /** Undefined when it is being started already, or its terminal was closed at once. */
  restart: (run: RunEntry) => Promise<RunEntry | undefined>
  /** Resolves once its terminal is closed. */
  stop: (run: RunEntry) => Promise<void>
  /** The command as it was typed, with the options of the run: its output begins after it. */
  typed: (run: RunEntry) => Promise<string>
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const refuse = (text: string): ToolAnswer => ({ text, failed: true })

/** `waitMs` is only given by tests. */
export const createAgentTools = (orca: OrcaWorkerApi, { workspaces, scanner, help, runs, launch, restart, stop, typed }: Sources, waitMs = WAIT_MS) => {
  type Place = { worktree: Worktree; settings: Settings; all: Runnable[]; builds: Awaited<ReturnType<Scanner['tasksIn']>>['builds'] }

  const look = async (worktree: Worktree, settings: Settings): Promise<Place> => {
    const { projects, builds } = await scanner.tasksIn(worktree.path, settings)
    return { worktree, settings, builds, all: runnablesOf(projects, builds) }
  }

  const listText = (some: readonly Runnable[], { builds }: Place): string => some.map((one) => runnableText(one, builds.length)).join('\n')

  /** Gradle's tasks are only all known once it listed them, which the panel asks for. */
  const partlyKnown = ({ builds }: Place): string =>
    builds.some((build) => build.tool === 'gradle' && build.listedAt === null)
      ? '\n\nGradle has not listed all tasks yet, so others can exist: run them by their full path, such as :app:test.'
      : ''

  const list = (place: Place, query: string): ToolAnswer => {
    const { all, builds, worktree } = place
    if (builds.length === 0) return refuse(`There is no Gradle or Maven build in ${worktree.path}.`)
    const found = query ? closestTo(all, query) : all.filter((one) => one.saved || one.project.target.module === '')
    if (found.length === 0) return { text: `Nothing here is called like "${query}".${partlyKnown(place)}` }
    const more = (query ? found.length : all.length) - Math.min(found.length, MAX_LISTED)
    return { text: `${listText(found.slice(0, MAX_LISTED), place)}${more > 0 ? `\n\n${more} more, ${all.length} in all: give a query to find the others, such as a module's name.` : ''}${partlyKnown(place)}` }
  }

  /** The run as it is once its task ended, or at `until`. Undefined when it is no longer listed: its terminal was closed. */
  const settle = async (run: RunEntry, until: number): Promise<RunEntry | undefined> => {
    for (; ; await sleep(CHECK_MS)) {
      const now = await runs.find(run.key)
      if (now?.id !== run.id) return undefined
      if (isDone(now) || Date.now() >= until) return now
    }
  }

  /** Read for this answer only: it can hold secrets, so it is neither saved nor logged. */
  const outputText = async (run: RunEntry): Promise<string> => {
    try {
      const { lines } = await orca.host.call('terminal.read', { terminalId: run.terminalId, maxLines: LINES_READ })
      const output = outputOf(lines, { id: run.id, command: await typed(run) })
      return output ? `\n\nEnd of the output:\n${output}` : ''
    } catch {
      return '\n\nIts output could not be read.'
    }
  }

  const tell = async (run: RunEntry, before = '', until = Date.now() + waitMs): Promise<ToolAnswer> => {
    const now = await settle(run, until)
    if (!now) return { text: `${before}"${nameOf(run)}" was stopped: its terminal was closed.` }
    const next = isDone(now) ? '' : ' Use task_status to wait for it.'
    return { text: `${before}${reportOf(now, Date.now())}${next}\nCommand: ${now.tool === 'shell' ? now.line : now.command}${await outputText(now)}` }
  }

  const start = async (job: AgentJob): Promise<ToolAnswer> => {
    const { run, already } = await launch(job)
    if (!run) return refuse('It did not start, or its terminal was closed at once.')
    return tell(run, already ? 'It was running already, so it was not started again: restart_task does that. ' : '')
  }

  const inputOf = ({ worktree }: Place, { project, script }: Runnable): RunInput => ({
    workspaceId: worktree.id, projectPath: project.path, projectName: project.name, tool: project.tool, script, target: project.target
  })

  const run = async (place: Place, asked: string, label: string): Promise<ToolAnswer> => {
    const { worktree, settings, builds } = place
    if (!asked) return refuse('Say which task to run.')
    if (builds.length === 0) return refuse(`There is no Gradle or Maven build in ${worktree.path}.`)
    const labelOf = (build: (typeof builds)[number]): string => buildLabel(build, builds)
    const scripts = label.toLowerCase() === SCRIPTS_NAME.toLowerCase()
    const chosen = scripts ? [] : label ? builds.filter((build) => labelOf(build) === label) : builds
    if (chosen.length === 0 && !scripts) return refuse(`There is no build in "${label}". The builds are in: ${builds.map(labelOf).join(', ')}`)
    const all = place.all.filter((one) => (one.project.tool === 'shell' ? scripts || !label : chosen.some((build) => build.id === one.project.target.buildId)))

    const several = (labels: readonly string[]): ToolAnswer => refuse(`Nothing was started: several have "${asked}". Give the build too, one of: ${[...new Set(labels)].join(', ')}`)
    const named = namedExactly(all, asked)
    if (named.length === 1) return start({ input: inputOf(place, named[0]) })
    if (named.length > 1) return several(named.map((one) => one.build))

    // What the person saved is theirs to write; an agent only gets to run tasks.
    const sign = shellSign(asked, settings.shell)
    if (sign) return refuse(`Nothing was started: ${JSON.stringify(sign)} cannot be used in a task or its options here.`)

    // Not a name: a line of tasks, when every one of them exists.
    const worktrees = await workspaces.all()
    const fits = chosen.filter(({ id }) => {
      const { tasks, certain } = help.unknown(scanner.build(id), asked, worktrees)
      // Where Gradle did not list them yet, a full path is taken at its word. Other words may be no tasks at all.
      return tasks.every((task) => !certain && task.startsWith(':'))
    })
    if (fits.length > 1) return several(fits.map(labelOf))
    if (fits.length === 0) {
      const closest = closestTo(all, asked).slice(0, MAX_CLOSEST)
      return refuse(`Nothing was started: "${asked}" is not the name of a task, saved command or script here.${closest.length > 0 ? ` The closest are:\n${listText(closest, place)}` : ''}${partlyKnown(place)}`)
    }
    const [{ id, name, tool }] = fits
    const line = help.ready(scanner.build(id), null, asked, worktrees, settings.alsoMake)
    return start({ input: { workspaceId: worktree.id, projectPath: id, projectName: name, tool, script: line, target: { buildId: id, module: '' } }, line })
  }

  /** The runs of the agent's worktree, up to date. */
  const runsIn = async ({ worktree }: Place): Promise<RunEntry[]> => {
    await runs.refresh()
    const worktrees = await workspaces.all()
    return (await runs.list()).filter((one) => ownerOf(one, worktrees)?.path === worktree.path)
  }

  /** Those of one name, as list_tasks or an answer gave it, or of the line that was run. */
  const called = (own: readonly RunEntry[], { all, builds, worktree }: Place, asked: string, label: string): RunEntry[] => {
    const keys = new Set(namedExactly(all, asked).map((one) => scriptKey(one.project.path, one.script)))
    const labels = new Map([[scriptsId(worktree.path), SCRIPTS_NAME], ...builds.map((build) => [build.id, buildLabel(build, builds)] as const)])
    return own.filter(
      (one) =>
        (!label || labels.get(one.target.buildId) === label) &&
        (keys.has(one.key) || [nameOf(one), one.line ?? ''].some((name) => name !== '' && plain(name) === plain(asked)))
    )
  }

  const notRun = (own: readonly RunEntry[], asked: string): ToolAnswer =>
    refuse(`"${asked}" was not run here, or its terminal was closed.${own.length > 0 ? ` The runs are: ${own.map(nameOf).join(', ')}` : ''}`)

  const status = async (place: Place, asked: string): Promise<ToolAnswer> => {
    const own = await runsIn(place)
    if (!asked) {
      const lines = own.map((one) => `- ${reportOf(one, Date.now())}${one.agent ? '' : ' Started by the person.'}`)
      return { text: lines.join('\n') || 'Nothing was run here.' }
    }
    const found = called(own, place, asked, '')
    return found.length === 0 ? notRun(own, asked) : tell(found.reduce((a, b) => (b.startedAt > a.startedAt ? b : a)))
  }

  /** Does something to the one run of this name. Never to one of several: the wrong one would end. */
  const withRun = async (place: Place, asked: string, label: string, act: (run: RunEntry) => Promise<ToolAnswer>): Promise<ToolAnswer> => {
    const own = await runsIn(place)
    const found = asked ? called(own, place, asked, label) : []
    if (found.length === 0) return notRun(own, asked)
    if (found.length > 1) return refuse(`Nothing was done: several runs are called "${asked}". Give the build too. They are:\n${found.map((one) => `- ${one.command}`).join('\n')}`)
    return act(found[0])
  }

  const restartRun = async (run: RunEntry): Promise<ToolAnswer> => {
    // Ending it can take a while too: both fit in one wait.
    const until = Date.now() + waitMs
    const now = await restart(run)
    return now ? tell(now, 'Restarted. ', until) : refuse('It was not restarted: it is being started already, or its terminal was closed at once.')
  }

  const stopRun = async (run: RunEntry): Promise<ToolAnswer> => {
    const name = `"${nameOf(run)}"`
    if (!run.agent) return refuse(`${name} was not stopped: the person started it. Ask them to stop it, with ■ in the JVM Build Runner panel.`)
    if (isFinished(run)) return { text: `Nothing to stop: ${reportOf(run, Date.now())}` }
    await stop(run)
    return { text: `${name} was stopped, and its terminal closed.` }
  }

  /** The tools as an agent that works in this folder gets them. */
  return (cwd: string): ToolServer => ({
    name: 'jvm-builds',
    version: VERSION,
    // Agents are not told of tools they may not use.
    instructions: async () => ((await readSettings(orca)).agents ? INSTRUCTIONS : null),
    tools: async () => ((await readSettings(orca)).agents ? TOOLS : []),
    call: async (tool, args) => {
      const settings = await readSettings(orca)
      if (!settings.agents) return refuse(OFF)
      const worktree = await workspaces.at(cwd)
      if (!worktree) return refuse(`${cwd} is in no workspace that Orca has on this machine.`)
      const text = (name: string): string => (args[name] ?? '').trim()
      const place = await look(worktree, settings)
      if (tool === 'list_tasks') return list(place, text('query'))
      if (tool === 'run_task') return run(place, text('task'), text('build'))
      if (tool === 'restart_task') return withRun(place, text('task'), text('build'), restartRun)
      if (tool === 'stop_task') return withRun(place, text('task'), text('build'), stopRun)
      if (tool === 'task_status') return status(place, text('task'))
      return refuse(`There is no tool named ${tool}.`)
    }
  })
}
