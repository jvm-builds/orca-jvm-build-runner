// Shared data shapes: the worker produces them, the panel renders them. All plain JSON.
import type { Completion } from './complete'

/** The build tool that runs a project's tasks. */
export type Tool = 'gradle'

/** How the terminal command is written: POSIX shells (bash, zsh, Git Bash) or PowerShell. */
export type ShellSyntax = 'posix' | 'powershell'

/** A Gradle command the person named: tasks and options, in steps separated by "&&" (core/command-line.ts). */
export type SavedCommand = { id: string; name: string; line: string }

export type ScriptInfo = {
  name: string
  /** The command line it stands for, as rows show it. */
  command: string
  /** Gradle task group ("build", "verification"...), shown as the row's grey text. */
  group?: string
  /** Gradle task description, shown in the tooltip. */
  description?: string
  /** For a build-wide Gradle row: how many modules have this task. */
  modules?: number
  /** The command this row runs; its `name` is then only an id (savedScript). */
  saved?: SavedCommand
}

/** Where and how a row runs: from the build root, with tasks prefixed for its module. */
export type GradleTarget = {
  /** Id of the build: the folder holding settings.gradle(.kts) or the lone build file. */
  buildId: string
  /** '' for build-wide rows (run in every module that has the task), ':app:' for module :app. */
  taskPrefix: string
}

/** One node of a Gradle build, the whole build or a module, and its tasks. */
export type ScriptProject = {
  name: string
  /** A unique id: "gradle:<build>" or "gradle:<build>|:<module>". */
  path: string
  /** Path relative to the workspace root; '.' for the root itself. */
  relPath: string
  tool: Tool
  scripts: ScriptInfo[]
  gradle: GradleTarget
  /** Modules: how many tasks the module has; `scripts` may carry only some (see core/filter.ts). */
  taskCount?: number
}

/** Where a Gradle build's task list comes from; 'files' until the person asks Gradle for the first time. */
export type GradleTaskSource = 'files' | 'loading' | 'gradle' | 'error'

/** One Gradle build of the workspace; its nodes are the ScriptProjects whose gradle.buildId is `id`. */
export type GradleBuildInfo = {
  id: string
  name: string
  relPath: string
  /** The folder holding the gradlew that runs it, or null when there is none (the local installation is used). */
  wrapperDir: string | null
  moduleCount: number
  tasks: GradleTaskSource
  /** The build files changed since Gradle last listed the tasks. */
  stale: boolean
  /** Why the last task listing failed: message and the end of Gradle's output. */
  error: string | null
  /** When Gradle last listed the tasks (ms), or null. */
  listedAt: number | null
}

export type WorkspaceInfo = { id: string; name: string; path: string }

export type ScanResult = {
  workspace: WorkspaceInfo | null
  /** Every node of every build: the build-wide one first, then its modules. */
  projects: ScriptProject[]
  builds: GradleBuildInfo[]
  /** Why there is nothing to show (no workspace, remote host...), or null. */
  notice: string | null
  /** Some Gradle module tasks were left out to keep the answer small (a very broad search). */
  truncated?: boolean
}

/** One task, or one saved command, of one node. `script` is its name; `key` is scriptKey(projectPath, script). */
export type ScriptRef = { key: string; projectPath: string; projectName: string; script: string }

export type RunEntry = ScriptRef & {
  /** Names the file the run's exit code is written to (services/exit-files.ts). */
  id: string
  terminalId: string
  workspaceId: string
  tool: Tool
  /** What a restart needs to build the command again with the settings of that moment. */
  gradle: GradleTarget & { wrapperDir: string | null }
  /** The name of a saved command. */
  title?: string
  /** What a saved command, or one typed to run once, runs: `script` and the module say it for all others. */
  line?: string
  /** How many steps of `line` are done. */
  step?: number
  /** The command, without the part that saves its exit code. */
  command: string
  startedAt: number
  /** When the exit code was written; unset while it runs. */
  finishedAt?: number
  exitCode?: number
}

/** The newest finished run; `seen` once the person clicked the status bar item that shows it. */
export type LastRun = RunEntry & { seen?: boolean }

/** How often a task was run in all the worktrees of its project: `key` is a shared key (core/worktrees.ts). */
export type UsageEntry = { key: string; count: number; lastRunAt: number }

/** One row of a section: what running the task takes, and what the row shows; `title` is a saved command's name. */
export type SectionRow = RunInput & { key: string; title?: string; command: string; place: string; count: number; pinned: boolean }

/** The tasks of one worktree in the Frequent and Running tabs. */
export type WorktreeSection = { name: string; path: string; hint: string; current: boolean; rows: SectionRow[] }

/** `pins` holds script keys: a pin counts for every worktree of its project. */
export type RunnerState = { runs: RunEntry[]; pins: string[]; sections: WorktreeSection[] }

/** What the command editor shows while the person types. */
export type CommandHelp = Completion & {
  notes: string[]
  /** Where the tasks come from: Gradle's list of this build, its list in another worktree, or the build files. */
  source: 'gradle' | 'other' | 'files'
}

export type RunInput = {
  workspaceId: string
  projectPath: string
  projectName: string
  tool: Tool
  script: string
  gradle: GradleTarget
}
