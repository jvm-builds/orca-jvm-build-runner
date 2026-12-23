// The tools agents get: they see what the panel shows of their worktree, and start runs that show there like any other.
import type { OrcaWorkerApi } from 'orca/worker'
import type { CallContext, Tool, ToolAnswer, ToolServer } from '../core/mcp'
import { joinSteps, shellSign } from '../core/command-line'
import { buildCallsOf } from '../core/shell-builds'
import { findingsOf, FIX_ASK, isDone, LINES_READ, NOT_SHOWN, ownOutput, rangeOf, reportOf, searchOutput, SHORT_TAIL, SUCCESS_TAIL, tailOf, type TypedRun } from '../core/run-report'
import { outcomeOf } from '../core/run-status'
import { buildLabel, closestTo, namedExactly, plain, queryWords, runnablesOf, runnableText, type Runnable } from '../core/runnables'
import { formatDuration, isFinished, nameOf } from '../core/run-status'
import { scriptKey } from '../core/runner-state'
import { SCRIPTS_NAME, scriptsId } from '../core/scripts'
import { ownerOf } from '../core/sections'
import type { RunEntry, RunInput } from '../core/types'
import type { Worktree } from '../core/worktrees'
import type { CommandHelper } from './command-help'
import type { Runs } from './runs'
import type { Scanner } from './scan'
import { readSettings, type Settings } from './settings'
import { KEPT_LINES } from './kept-output'
import { countsText, type TestResults } from '../core/test-results'
import { searchPattern } from './safe-search'
import type { Workspaces } from './workspace'

/** How long a call waits for a run to end. Some agents give up on a tool after a minute. */
const WAIT_MS = 45_000
/**
 * Claude Code waits for a call as long as it lasts, and moves one past two minutes to the background, so the agent goes
 * on with its work. It gives up on a call that sends nothing for 30 minutes: progress messages keep a longer one alive.
 */
const CLAUDE_CODE = 'claude-code'
const LONG_WAIT_MS = 4 * 60 * 60_000
const SILENT_WAIT_MS = 25 * 60_000
const PROGRESS_MS = 20_000
/** What runs until it is stopped is only waited for this long: enough to see it fail at once. */
const QUICK_MS = 5000
const CHECK_MS = 250
const SLOW_CHECK_MS = 1000

const MAX_LISTED = 40
const MAX_CLOSEST = 8

const VERSION = '1'

const INSTRUCTIONS =
  'Runs, restarts and stops the Gradle and Maven tasks of this project, and the commands and scripts the person saved under a name of their own, such as "Deploy shop" or "Start server". ' +
  'When the person asks which tasks there are, or to run, build, test, deploy, start, stop or reset something, look for it here with list_tasks before you type gradlew or mvnw in a shell or search the repository for a script: ' +
  'their own commands are only known here, and they see these runs in their Orca panel.'

/** With "Agents: Run Gradle and Maven only through the plugin" on. */
const ONLY_HERE =
  ' The person wants every Gradle and Maven command to run here, not in your shell: also the tests, compiles and dependency reports you run to check your own changes. ' +
  'Give run_task the tasks and their options, such as ":orders:test --tests PriceTest" or "-pl orders -am verify", instead of typing gradlew, gradle, mvnw or mvn. ' +
  'A failed run gives the failed tests and compile errors first; task_output searches the rest of its output, instead of grep or tail. ' +
  'Only use the shell for what run_task refuses: variables set before the command, or a build that list_tasks does not know.'

const BUILD = { type: 'string', description: `The folder of the build, as list_tasks gives it, or "${SCRIPTS_NAME}" for a script. Only needed when several have the name.` } as const

const BACKGROUND = {
  type: 'boolean',
  description:
    'true for what keeps running until it is stopped, such as a server or a watch, or for a run the person asked not to wait for, such as tests "in the background": the answer comes after a few seconds, once it started, instead of waiting for its end. Never only because it may take long. What the person marked "Keeps running" is always started so.'
} as const

/** Why the end of a run is not waited for: the person marked it "Keeps running", or the agent gave background. */
type Lasting = false | 'marked' | 'background'

const TOOLS: readonly Tool[] = [
  {
    name: 'list_tasks',
    description:
      'Lists what can be run in this project: the commands and scripts the person saved under a name, then Gradle and Maven tasks and goals (gradlew, mvnw). ' +
      'Give the words of the person as the query: "deploy shop" finds the saved command "Deploy shop and restart the server". If several fit, ask the person which one.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Words to look for. Leave it out to see the saved commands and the tasks of the whole build.' } }
    }
  },
  {
    name: 'run_task',
    description:
      'Runs a saved command, a script, or Gradle or Maven tasks with their options (build, test, compile, dependencies...) in a terminal of its own that the person sees, and answers with how it ended: the failed tests and compile errors first, then the end of its output. ' +
      'It waits 45 seconds at most. When it answers "still running", never run it again: ask task_status, which waits for its end. ' +
      'For what keeps running until it is stopped, such as a server, or when the person asks not to wait, give background: it then answers after a few seconds, once it started. A name that does not exist starts nothing. ' +
      'For several in a row that depend on each other, run the next one once the one before succeeded. Tell the person the full name of what you started.',
    inputSchema: {
      type: 'object',
      properties: {
        task: {
          type: 'string',
          description:
            'The exact name from list_tasks, alone and without arguments for a saved command or a script. Or a line of tasks with their options, with && between steps: ":app:clean && :app:test --tests PriceTest". No other shell commands.'
        },
        build: BUILD,
        background: BACKGROUND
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
      properties: { task: { type: 'string', description: 'The name that was run. task_status lists the runs.' }, build: BUILD, background: BACKGROUND },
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
    name: 'task_output',
    description:
      'Reads more of the output of a run of this project than its answer gave, such as a Gradle or Maven build, its tests or a dependency report: the lines that match a search, with 2 lines around each, or a range of lines. ' +
      'Use it instead of grep, tail or a file. A run whose terminal the plugin closed keeps its last 2000 lines for 30 minutes.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'The name that was run. task_status lists the runs.' },
        build: BUILD,
        search: { type: 'string', description: 'A regular expression, or words that must all be on the line; the case does not matter. Such as "FAILED|error:" or "jackson-databind".' },
        from: { type: 'integer', description: 'Without search: the first line to give, 1 for the first, -100 for the 100th from the end. By default the last 100.' },
        lines: { type: 'integer', description: 'Without search: how many lines, 100 at most.' }
      },
      required: ['task']
    }
  },
  {
    name: 'task_status',
    description:
      'How a run goes or how it ended, with the end of its output. Waits for the end of one that still runs, as long as your app lets it, except for what keeps running until it is stopped, such as a server: that one answers at once. It starts nothing.',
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
  typed: (run: RunEntry) => Promise<TypedRun>
  /** What its tests gave, or null when it ran none. */
  testResults: (run: RunEntry) => TestResults | null
  /** What a run printed, once the plugin closed its terminal. */
  kept: (run: RunEntry) => readonly string[] | undefined
  /** Gradle's listings of all tasks. */
  listings: {
    /** Asks Gradle about those of these builds that are due, at once: see "Automatic loading". Answers with them. */
    start: (buildIds: readonly string[]) => Promise<string[]>
    /** Whether Gradle is being asked about it, or it waits for its turn. */
    busy: (buildId: string) => boolean
  }
  /** Whether the person marked it "Keeps running", such as a server: nobody waits for its end. */
  keepsRunning: (run: RunEntry) => Promise<boolean>
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const refuse = (text: string): ToolAnswer => ({ text, failed: true })

/** How long calls wait, and how often they tell how it goes. Only tests give other ones. */
export type AgentTiming = { waitMs: number; progressMs: number; quickMs: number }

export const createAgentTools = (
  orca: OrcaWorkerApi,
  { workspaces, scanner, help, runs, launch, restart, stop, typed, testResults, kept, listings, keepsRunning }: Sources,
  timing: AgentTiming = { waitMs: WAIT_MS, progressMs: PROGRESS_MS, quickMs: QUICK_MS }
) => {
  type Place = { worktree: Worktree; settings: Settings; all: Runnable[]; builds: Awaited<ReturnType<Scanner['tasksIn']>>['builds'] }

  /** `recent`: as its files were a moment ago, for what only needs the names of runs. */
  const look = async (worktree: Worktree, settings: Settings, recent = false): Promise<Place> => {
    const { projects, builds } = await scanner.tasksIn(worktree.path, settings, recent)
    return { worktree, settings, builds, all: runnablesOf(projects, builds) }
  }

  const listText = (some: readonly Runnable[], { builds }: Place): string => some.map((one) => runnableText(one, builds.length)).join('\n')

  /** Gradle's tasks are only all known once it listed them. */
  const partlyKnown = ({ builds }: Place): string => {
    const unlisted = builds.filter((build) => build.tool === 'gradle' && build.listedAt === null)
    if (unlisted.length === 0) return ''
    const busy = unlisted.some((build) => listings.busy(build.id)) ? ' Gradle is listing them now: ask list_tasks again in a minute.' : ''
    return `\n\nGradle has not listed all tasks yet, so others can exist: run them by their full path, such as :app:test.${busy}`
  }

  /**
   * Has Gradle list the builds of the worktree that it never listed, or whose files changed, so that the agent gets
   * every task and the module that has it. Waits for it as long as the agent's app waits for a call. Answers with what
   * to tell the agent first, or null when none was due: "Gradle: List tasks automatically" off, a build loaded by a
   * click, or one whose last listing failed. The person is told by a notification, and the agent's app at once.
   */
  const listFirst = async (worktree: Worktree, settings: Settings, context: CallContext): Promise<string | null> => {
    const { builds } = await scanner.tasksIn(worktree.path, settings)
    const asked = await listings.start(builds.filter((build) => build.tool === 'gradle').map((build) => build.id))
    if (asked.length === 0) return null
    const names = builds.filter((build) => asked.includes(build.id)).map((build) => build.name).join(', ')
    const began = Date.now()
    const saying = `Gradle is listing every task of ${names} first, as it never did or its build files changed: this can take a minute.`
    context.progress?.(saying)
    const until = untilFor(context, true)
    for (let told = began; asked.some(listings.busy) && Date.now() < until && !context.signal?.aborted; await sleep(SLOW_CHECK_MS)) {
      if (context.progress && Date.now() - told >= timing.progressMs) {
        told = Date.now()
        context.progress(`Gradle is still listing the tasks of ${names}, for ${formatDuration(told - began)}.`)
      }
    }
    return asked.some(listings.busy)
      ? `${saying} It still runs: tell the person, and ask list_tasks again in a minute.\n\n`
      : `Gradle first listed every task of ${names}, in ${formatDuration(Date.now() - began)}: tell the person why it took a while.\n\n`
  }

  /**
   * A task at the root of a Gradle build runs in every module that has it. When the words name a module too, the agent
   * is told how to run it there alone, if Gradle did not list it in that module already.
   */
  const rootHint = (found: readonly Runnable[], { all }: Place, query: string): string => {
    const words = new Set(queryWords(query))
    const root = found.find((one) => !one.saved && one.project.tool === 'gradle' && one.project.target.module === '' && !one.name.includes(':'))
    if (!root) return ''
    const modules = [...new Set(all.filter((one) => one.project.target.buildId === root.project.target.buildId).map((one) => one.project.target.module))]
    const module = modules.find((path) => path !== '' && words.has(path.split(':').at(-1)!.toLowerCase()))
    if (!module || all.some((one) => plain(one.name) === `${module}:${root.name}`.toLowerCase())) return ''
    return `\n\n${root.name} has no module here: Gradle runs it in every module that has it. For one module, run it by its path, such as :${module}:${root.name}.`
  }

  const list = (place: Place, query: string): ToolAnswer => {
    const { all, builds, worktree } = place
    if (builds.length === 0) return refuse(`There is no Gradle or Maven build in ${worktree.path}.`)
    const found = query ? closestTo(all, query) : all.filter((one) => one.saved || one.project.target.module === '')
    if (found.length === 0) return { text: `Nothing here is called like "${query}".${partlyKnown(place)}` }
    const more = (query ? found.length : all.length) - Math.min(found.length, MAX_LISTED)
    const hint = query ? rootHint(found.slice(0, MAX_LISTED), place, query) : ''
    return { text: `${listText(found.slice(0, MAX_LISTED), place)}${more > 0 ? `\n\n${more} more, ${all.length} in all: give a query to find the others, such as a module's name.` : ''}${hint}${partlyKnown(place)}` }
  }

  /**
   * Until when a call waits. Starting something waits a little: a server never ends, and the agent goes on once it saw it
   * start. Waiting for the end (`long`) lasts as long as the agent's app lets it.
   */
  const untilFor = ({ client, progress }: CallContext, long = false): number =>
    Date.now() + (long && client === CLAUDE_CODE ? (progress ? LONG_WAIT_MS : SILENT_WAIT_MS) : timing.waitMs)

  /**
   * The run as it is once its task ended, at `until`, or once the agent gave up the call. Undefined when it is no
   * longer listed: its terminal was closed. Tells the agent's app how it goes meanwhile, when it asked for that.
   */
  const settle = async (run: RunEntry, until: number, { progress, signal }: CallContext): Promise<RunEntry | undefined> => {
    const began = Date.now()
    for (let told = began; ; await sleep(Date.now() - began < 10_000 ? CHECK_MS : SLOW_CHECK_MS)) {
      const now = await runs.find(run.key)
      if (now?.id !== run.id) return undefined
      if (isDone(now) || Date.now() >= until || signal?.aborted) return now
      if (progress && Date.now() - told >= timing.progressMs) {
        told = Date.now()
        progress(reportOf(now, told))
      }
    }
  }

  /** What a run printed: from its terminal, or what was kept once the plugin closed it. */
  const linesOf = async (run: RunEntry, max = LINES_READ): Promise<readonly string[] | undefined> => {
    if (run.closed) return kept(run)
    try {
      return (await orca.host.call('terminal.read', { terminalId: run.terminalId, maxLines: max })).lines
    } catch (error) {
      // The plugin closed it since the run was looked up.
      const lines = kept(run)
      if (lines) return lines
      throw error
    }
  }

  /**
   * Read for this answer only: it can hold secrets, so it is neither saved nor logged. A failed run gives first what
   * its tests and output say went wrong, then a shorter end.
   */
  const outputText = async (run: RunEntry): Promise<string> => {
    let output: string | null
    try {
      const lines = await linesOf(run)
      if (!lines) return '\n\nIts terminal was closed, and its output is no longer kept.'
      output = ownOutput(lines, await typed(run))
    } catch {
      return '\n\nIts output could not be read.'
    }
    const hidden = output === null ? `\n\n${NOT_SHOWN}` : ''
    output ??= ''
    // A run that succeeded: its tests and a short end. task_output reads the rest.
    if (outcomeOf(run) === 'success') {
      const tests = run.tests ? `\n\nTests: ${countsText(run.tests)}.` : ''
      const tail = tailOf(output, SUCCESS_TAIL)
      return `${tests}${tail ? `\n\nEnd of the output:\n${tail}` : ''}${output.split('\n').length > SUCCESS_TAIL ? '\n\ntask_output reads the rest of its output.' : ''}${hidden}`
    }
    const findings = outcomeOf(run) === 'failure' ? findingsOf(output, testResults(run)) : { text: '', fixable: false }
    if (!findings.text) return output ? `\n\nEnd of the output:\n${tailOf(output)}` : hidden
    const tail = tailOf(output, SHORT_TAIL)
    return `\n\n${findings.text}${tail ? `\n\nEnd of the output:\n${tail}` : ''}${hidden}${findings.fixable ? `\n\n${FIX_ASK}` : ''}`
  }

  /**
   * How a run went, once it ended or the wait is over. With `lasting`, its answer only waits until `until`, a few
   * seconds after it started, or not at all for task_status: `marked` when the person marked it "Keeps running",
   * `background` when the agent gave background, for a server or for a run the person asked not to wait for.
   */
  const tell = async (run: RunEntry, context: CallContext, before: string, until: number, lasting: Lasting = false): Promise<ToolAnswer> => {
    const now = await settle(run, until, context)
    if (!now) return { text: `${before}"${nameOf(run)}" was stopped: its terminal was closed.` }
    const next = isDone(now)
      ? ''
      : lasting === 'marked'
        ? ' It keeps running until it is stopped, such as a server, so nobody waits for its end: go on. task_output reads its output, stop_task ends it.'
        : lasting === 'background'
          ? ' It runs in the background, so nobody waits for its end: go on. Unless it keeps running by design, such as a server, call task_status when you need its result, and before you say it works: task_status waits for its end. task_output reads its output, stop_task ends it.'
          : ' Use task_status to wait for its end, unless it keeps running by design, such as a server: then go on, and read its output with task_output.'
    return { text: `${before}${reportOf(now, Date.now())}${next}\nCommand: ${now.tool === 'shell' ? now.line : now.command}${await outputText(now)}` }
  }

  /** Until when starting it waits: a few seconds for what keeps running or runs in the background, the short wait for the rest. */
  const startWait = async (run: RunEntry, context: CallContext, background: boolean): Promise<{ until: number; lasting: Lasting }> => {
    const lasting: Lasting = (await keepsRunning(run)) ? 'marked' : background ? 'background' : false
    return { until: lasting ? Date.now() + timing.quickMs : untilFor(context), lasting }
  }

  const start = async (job: AgentJob, context: CallContext, background: boolean): Promise<ToolAnswer> => {
    const { run, already } = await launch(job)
    if (!run) return refuse('It did not start, or its terminal was closed at once.')
    const { until, lasting } = await startWait(run, context, background)
    return tell(run, context, already ? 'It was running already, so it was not started again: restart_task does that. ' : '', until, lasting)
  }

  const inputOf = ({ worktree }: Place, { project, script }: Runnable): RunInput => ({
    workspaceId: worktree.id, projectPath: project.path, projectName: project.name, tool: project.tool, script, target: project.target
  })

  /** What run_task would start for these words, or why it would not. */
  const resolve = async (place: Place, asked: string, label: string): Promise<AgentJob | ToolAnswer> => {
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
    if (named.length === 1) return { input: inputOf(place, named[0]) }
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
    return { input: { workspaceId: worktree.id, projectPath: id, projectName: name, tool, script: line, target: { buildId: id, module: '' } }, line }
  }

  const isJob = (found: AgentJob | ToolAnswer): found is AgentJob => 'input' in found

  const run = async (place: Place, asked: string, label: string, context: CallContext, background: boolean): Promise<ToolAnswer> => {
    const found = await resolve(place, asked, label)
    return isJob(found) ? start(found, context, background) : found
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

  const status = async (place: Place, asked: string, context: CallContext): Promise<ToolAnswer> => {
    const own = await runsIn(place)
    if (!asked) {
      const lines = own.map((one) => `- ${reportOf(one, Date.now())}${one.agent ? '' : ' Started by the person.'}`)
      return { text: lines.join('\n') || 'Nothing was run here.' }
    }
    const found = called(own, place, asked, '')
    if (found.length === 0) return notRun(own, asked)
    const last = found.reduce((a, b) => (b.startedAt > a.startedAt ? b : a))
    // What keeps running never ends: it is not waited for.
    const lasting: Lasting = (await keepsRunning(last)) ? 'marked' : false
    return tell(last, context, '', lasting ? Date.now() : untilFor(context, true), lasting)
  }

  /** Does something to the one run of this name. Never to one of several: the wrong one would end. */
  const withRun = async (place: Place, asked: string, label: string, act: (run: RunEntry) => Promise<ToolAnswer>): Promise<ToolAnswer> => {
    const own = await runsIn(place)
    const found = asked ? called(own, place, asked, label) : []
    if (found.length === 0) return notRun(own, asked)
    if (found.length > 1) return refuse(`Nothing was done: several runs are called "${asked}". Give the build too. They are:\n${found.map((one) => `- ${one.command}`).join('\n')}`)
    return act(found[0])
  }

  const restartRun = (context: CallContext, background: boolean) => async (run: RunEntry): Promise<ToolAnswer> => {
    // Ending it can take a while too: both fit in one wait, unless it keeps running, which is waited for once it started.
    const until = untilFor(context)
    const now = await restart(run)
    if (!now) return refuse('It was not restarted: it is being started already, or its terminal was closed at once.')
    const quick = await startWait(now, context, background)
    return tell(now, context, 'Restarted. ', quick.lasting ? quick.until : until, quick.lasting)
  }

  const stopRun = async (run: RunEntry): Promise<ToolAnswer> => {
    const name = `"${nameOf(run)}"`
    if (!run.agent) return refuse(`${name} was not stopped: the person started it. Ask them to stop it, with ■ in the JVM Build Runner panel.`)
    if (isFinished(run)) return { text: `Nothing to stop: ${reportOf(run, Date.now())}` }
    await stop(run)
    return { text: `${name} was stopped, and its terminal closed.` }
  }

  /** More of a run's output: what matches a search, or a range of lines. Read for this answer only, never saved or logged. */
  const readOutput = (search: string, from: string, count: string) => async (run: RunEntry): Promise<ToolAnswer> => {
    let text: string | null
    try {
      const lines = await linesOf(run, KEPT_LINES)
      if (!lines) return refuse(`"${nameOf(run)}" no longer has its output: its terminal was closed more than 30 minutes ago, or it ran again.`)
      text = ownOutput(lines, await typed(run))
    } catch {
      return refuse(`The output of "${nameOf(run)}" could not be read.`)
    }
    if (text === null) return refuse(NOT_SHOWN)
    if (search) return { text: searchOutput(text, search, searchPattern) }
    const start = Number.parseInt(from, 10)
    const size = Number.parseInt(count, 10)
    return { text: rangeOf(text, Number.isFinite(start) && start !== 0 ? start : -(Number.isFinite(size) ? Math.min(size, 100) : 100), Number.isFinite(size) ? size : undefined) }
  }

  /** Folders compared as Windows does: whatever the slashes and the case. */
  const sameFolder = (a: string, b: string): boolean => {
    const norm = (path: string): string => path.replace(/\\/g, '/').replace(/^\/([a-z])\//i, '$1:/').replace(/\/+$/, '').toLowerCase()
    return norm(a) === norm(b)
  }

  /**
   * Why an agent's shell command should go through run_task, with the call to make, or null when the plugin would not
   * run it the same: only with "Agents: Run Gradle and Maven only through the plugin" on, for a build it knows.
   */
  const insteadOf = async (workspaceId: string, command: string): Promise<string | null> => {
    const settings = await readSettings(orca)
    if (!settings.agentsOnly) return null
    const found = buildCallsOf(command)
    if (!found) return null
    const [first] = found.calls
    if (found.calls.some((call) => call.tool !== first.tool || call.dir !== first.dir)) return null
    const worktree = (await workspaces.all()).find((one) => one.id === workspaceId)
    if (!worktree) return null
    const place = await look(worktree, settings)
    const folder = (id: string): string => id.slice(id.indexOf(':') + 1)
    const dir = first.dir === null ? null : /^([a-z]:)?[\\/]/i.test(first.dir) ? first.dir : `${worktree.path}/${first.dir}`
    const builds = place.builds.filter((build) => build.tool === first.tool)
    const build = dir
      ? builds.find((one) => sameFolder(folder(one.id), dir) || (one.wrapperDir !== null && sameFolder(one.wrapperDir, dir)))
      : builds.length === 1 ? builds[0] : builds.find((one) => one.relPath === '.')
    if (!build) return null
    const line = joinSteps(found.calls.map((call) => call.args))
    const label = buildLabel(build, place.builds)
    if (!line || !isJob(await resolve(place, line, label))) return null
    const piped = found.piped ? ' Its answer gives the failed tests and compile errors first, and task_output searches the rest of its output: no grep, tail or file is needed.' : ''
    return `The person wants Gradle and Maven to run through the jvm-builds tools, not the shell. Call run_task with ${JSON.stringify({ task: line, build: label })} instead.${piped} If run_task is not loaded yet, search the tools for "jvm-builds run_task".`
  }

  /** The tools as an agent that works in this folder gets them. */
  const serverFor = (cwd: string): ToolServer => ({
    name: 'jvm-builds',
    version: VERSION,
    // Agents are not told of tools they may not use.
    instructions: async () => {
      const { agents, agentsOnly } = await readSettings(orca)
      return agents ? `${INSTRUCTIONS}${agentsOnly ? ONLY_HERE : ''}` : null
    },
    tools: async () => ((await readSettings(orca)).agents ? TOOLS : []),
    call: async (tool, args, context) => {
      const settings = await readSettings(orca)
      if (!settings.agents) return refuse(OFF)
      const worktree = await workspaces.at(cwd)
      if (!worktree) return refuse(`${cwd} is in no workspace that Orca has on this machine.`)
      const text = (name: string): string => (args[name] ?? '').trim()
      const background = text('background').toLowerCase() === 'true'
      if (tool === 'list_tasks') {
        const first = (await listFirst(worktree, settings, context)) ?? ''
        const answer = list(await look(worktree, settings), text('query'))
        return { ...answer, text: `${first}${answer.text}` }
      }
      const place = await look(worktree, settings, tool !== 'run_task')
      if (tool === 'run_task') {
        const answer = await run(place, text('task'), text('build'), context, background)
        // A task Gradle did not list yet can be in a shared script: once it listed them, the name may be known.
        if (!answer.failed || !answer.text.startsWith('Nothing was started')) return answer
        const first = await listFirst(worktree, settings, context)
        if (first === null) return answer
        const again = await run(await look(worktree, settings), text('task'), text('build'), context, background)
        return { ...again, text: `${first}${again.text}` }
      }
      if (tool === 'restart_task') return withRun(place, text('task'), text('build'), restartRun(context, background))
      if (tool === 'stop_task') return withRun(place, text('task'), text('build'), stopRun)
      if (tool === 'task_status') return status(place, text('task'), context)
      if (tool === 'task_output') return withRun(place, text('task'), text('build'), readOutput(text('search'), text('from'), text('lines')))
      return refuse(`There is no tool named ${tool}.`)
    }
  })

  return Object.assign(serverFor, { insteadOf })
}
