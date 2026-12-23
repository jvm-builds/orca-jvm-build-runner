// Shared data shapes: the worker produces them, the panel renders them. All plain JSON.
import type { Completion } from './complete'
import type { HookEntry, Hooks } from './hooks'
import type { TestCounts } from './test-results'

/** The build tool that runs a project's tasks. */
export type Tool = 'gradle' | 'maven'

/** What a run goes through: a build tool, or only the terminal's shell, for a script of the person's own (core/scripts.ts). */
export type RunTool = Tool | 'shell'

/** How the terminal command is written: POSIX shells (bash, zsh, Git Bash) or PowerShell. */
export type ShellSyntax = 'posix' | 'powershell'

/** A command the person named: tasks and options, in steps separated by "&&" (core/command-line.ts), or a script, any command of their shell. */
export type SavedCommand = { id: string; name: string; line: string }

export type ScriptInfo = {
  name: string
  /** The command line it stands for, as rows show it. */
  command: string
  /** The task's group ("build", "verification"...), shown as the row's grey text. */
  group?: string
  /** What the task does, shown in the tooltip. */
  description?: string
  /** For a build-wide row: how many modules have this task. */
  modules?: number
  /** The only one that has it. */
  module?: string
  /** The command this row runs; its `name` is then only an id (savedScript). */
  saved?: SavedCommand
}

/** Where a row runs. */
export type BuildTarget = {
  /** Id of the build: "gradle:<its folder>" or "maven:<its folder>". For scripts, "shell:<the worktree's folder>". */
  buildId: string
  /** '' for build-wide rows (run in every module that has the task), else the module: 'libs:core' with Gradle, 'libs/core' with Maven. */
  module: string
}

/** One node of a build, the whole build or a module, and its tasks; or the scripts of the worktree. */
export type ScriptProject = {
  name: string
  /** A unique id: "<build>" or "<build>|:<module>". */
  path: string
  /** Path relative to the workspace root; '.' for the root itself. */
  relPath: string
  tool: RunTool
  scripts: ScriptInfo[]
  target: BuildTarget
  /** Modules: how many tasks the module has; `scripts` may carry only some (see core/filter.ts). */
  taskCount?: number
}

/**
 * What a build's task list is: 'listed' when it is whole. Gradle's is made of the usual tasks ('files') until Gradle
 * is asked for the first time; Maven's is whole once Maven has downloaded the plugins. 'waiting': Gradle will be asked,
 * after another build or once the build files are still.
 */
export type TaskSource = 'files' | 'waiting' | 'loading' | 'listed' | 'error'

/** One build of the workspace; its nodes are the ScriptProjects whose target.buildId is `id`. */
export type BuildInfo = {
  id: string
  tool: Tool
  name: string
  relPath: string
  /** The folder holding the gradlew or mvnw that runs it, or null when there is none (the local installation is used). */
  wrapperDir: string | null
  moduleCount: number
  tasks: TaskSource
  /** Maven's plugins whose goals are not known yet. */
  missing: string[]
  /** The build files changed since Gradle last listed the tasks. */
  stale: boolean
  /** Whether the tasks load by themselves: 'off' by the setting, and for Maven; 'manual' when the person stopped it for this build. */
  auto: 'on' | 'off' | 'manual'
  /** They should load now, if the panel shows the build open. */
  due: boolean
  /** Why the last task listing failed: message and the end of the output. Null for a failure from before Orca last started. */
  error: string | null
  /** When Gradle last listed the tasks (ms), or null. */
  listedAt: number | null
  /** Maven: why a run's JVM options go through JAVA_TOOL_OPTIONS (core/run-options.ts). */
  jvmNote?: string
}

export type WorkspaceInfo = { id: string; name: string; path: string }

export type ScanResult = {
  workspace: WorkspaceInfo | null
  /** Every node of every build: the build-wide one first, then its modules. Last, when there is a build, the scripts. */
  projects: ScriptProject[]
  builds: BuildInfo[]
  /** Why there is nothing to show (no workspace, remote host...), or null. */
  notice: string | null
  /** Some module tasks were left out to keep the answer small (a very broad search). */
  truncated?: boolean
}

/** One task, or one saved command, of one node. `script` is its name; `key` is scriptKey(projectPath, script). */
export type ScriptRef = { key: string; projectPath: string; projectName: string; script: string }

export type RunEntry = ScriptRef & {
  /** Names the file the run's exit code is written to (services/exit-files.ts). */
  id: string
  terminalId: string
  workspaceId: string
  tool: RunTool
  target: BuildTarget
  /** An agent started it, and may stop it. One the person started stays theirs when an agent restarts it while it runs. */
  agent?: true
  /** The name of a saved command. */
  title?: string
  /** What a saved command, or one typed to run once, runs: `script` and the module say it for all others. */
  line?: string
  /** How many steps of `line` are done. */
  step?: number
  /** What runs before and after the task, as it was when the run started. */
  hooks?: Hooks
  /** The hook that runs, or where the run ended. */
  hook?: 'before' | 'after'
  /** The before command failed: the task did not start. */
  skipped?: boolean
  /** When the task started, after its before command. */
  begunAt?: number
  /** When the after command started: the task, or the before command that failed, had ended. */
  afterAt?: number
  /** The exit code of the after command, once it ran. */
  afterCode?: number
  /** Started in debug: the port the debugger listens on for its JVMs. 0 until it listens. */
  debug?: number
  /** The command, without the part that saves its exit code. */
  command: string
  startedAt: number
  /** When the exit code was written; unset while it runs. */
  finishedAt?: number
  /** The task's exit code, or that of the before command that failed: known while the after command still runs. */
  exitCode?: number
  /** What the JUnit reports it wrote count, once it ended: only numbers, never what failed. */
  tests?: TestCounts
  /** The plugin closed its terminal once it ended, as an agent's run does: it stays listed until dismissed or run again. */
  closed?: true
  /** It started with run options: the line typed in its terminal holds their values, which agents never read. */
  withOptions?: true
}

/** The newest finished run; `seen` once the person clicked the status bar item that shows it. */
export type LastRun = RunEntry & { seen?: boolean }

/** How often a task was run in all the worktrees of its project: `key` is a shared key (core/worktrees.ts). */
export type UsageEntry = { key: string; count: number; lastRunAt: number }

/** One row of a section: what running the task takes, and what the row shows; `title` is a saved command's name. */
export type SectionRow = RunInput & { key: string; title?: string; command: string; place: string; count: number; pinned: boolean }

/** A build of a section, or its scripts: a node of the tree, holding the rows whose target.buildId is `id`. */
export type SectionBuild = {
  id: string
  name: string
  tool: RunTool
}

/** The tasks of one worktree in the Frequent and Running tabs; `builds` holds those of `rows`, in the All tab's order. */
export type WorktreeSection = { name: string; path: string; hint: string; current: boolean; builds: SectionBuild[]; rows: SectionRow[] }

/** `pins` and the keys of `hooks` are script keys: both count for every worktree of the project. */
export type RunnerState = { runs: RunEntry[]; pins: string[]; hooks: HookEntry[]; sections: WorktreeSection[] }

/** What the command editor shows while the person types. */
export type CommandHelp = Completion & {
  notes: string[]
  /** Where the tasks come from: the whole list of this build, Gradle's list of it in another worktree, or only what the build files say. */
  source: 'listed' | 'other' | 'files'
}

export type RunInput = {
  workspaceId: string
  projectPath: string
  projectName: string
  tool: RunTool
  script: string
  target: BuildTarget
}
