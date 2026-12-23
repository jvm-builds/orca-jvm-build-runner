// The panel <-> worker contract, declared once: src/panel/store.ts and src/worker.ts both read it.
import type { BuildTimes } from './core/build-times'
import type { CodeState, DebugState, ObjectRef, SavedBreakpoint, StepKind, Variable } from './core/debug'
import type { ViewRequest } from './core/filter'
import type { Hooks } from './core/hooks'
import type { SourceId } from './core/source-id'
import type { CommandHelp, RunInput, RunnerState, ScanResult } from './core/types'

export type KeyInput = { key: string }

/** A command line as typed. Tasks that do not say where they run are those of `module`, when the editor was opened from one. */
export type LineInput = { buildId: string; module: string | null; line: string }

/** A file of a worktree. `path` starts from the folder of the worktree, `root`. */
export type FileInput = { root: string; path: string }

declare module 'orca' {
  interface PluginRequests {
    /** Scans the focused workspace for builds; `ViewRequest` says which module tasks to send. */
    'scripts.scan': { input: ViewRequest; output: ScanResult }
    /** Runs, pins and the sections of the Frequent and Running tabs; runs whose terminal was closed are dropped. */
    'runner.state': { output: RunnerState }
    /** Runs a task in a new terminal, or focuses its terminal when it already runs. Orca only goes to the terminal when the task runs in the focused worktree. */
    'script.run': { input: RunInput & { debug?: boolean }; output: RunnerState }
    /** Closes the task's terminal. One whose after command runs always first gets Ctrl+C, and its terminal closes once that command ended. */
    'script.stop': { input: KeyInput; output: RunnerState }
    'script.restart': { input: KeyInput; output: RunnerState }
    /** Saves the commands that run before and after a task or a saved command, for every worktree of the project; both empty forgets them. */
    'hooks.save': { input: KeyInput & Hooks; output: RunnerState }
    'script.focus': { input: KeyInput; output: RunnerState }
    /** Starts an agent in the worktree of a failed run, with what failed: "Ask an agent to fix". */
    'script.fix': { input: KeyInput; output: RunnerState }
    /** Takes off the row of a run whose terminal the plugin closed. */
    'script.dismiss': { input: KeyInput; output: RunnerState }
    'script.keep': { input: KeyInput; output: RunnerState }
    'script.pin': { input: KeyInput & { pinned: boolean }; output: RunnerState }
    /** Forgets every run count. */
    'usage.clear': { output: RunnerState }
    /** The tab a panel that just loaded must show: 'frequent' when a click on the status bar opened it. */
    'panel.tab': { output: { tab: 'frequent' | 'debug' | null } }
    /** The person has Gradle list every task of a build, or Maven download the plugins that are missing, in the background; `tasks.changed` follows. */
    'tasks.refresh': { input: { buildId: string }; output: { listing: boolean } }
    /**
     * The panel shows these builds open: Gradle is asked for the tasks of those that are due, one build at a time.
     * `asked`: the person clicked for it. `queued` says whether any was due; `tasks.changed` follows for each.
     */
    'tasks.load': { input: { buildIds: string[]; asked?: boolean }; output: { queued: boolean } }
    /** Whether a Gradle build's tasks load by themselves, in every worktree of its project. Forgets an earlier failure. */
    'tasks.automatic': { input: { buildId: string; on: boolean }; output: { on: boolean } }
    /** How long the project's Gradle builds took, from Gradle's logs; null while the setting is off, or without a Gradle build. */
    'build.times': { output: BuildTimes | null }
    /** What the command editor shows for the line typed so far. The build tool is not asked. */
    'command.help': { input: LineInput & { cursor: number }; output: CommandHelp }
    /** Runs a line that is not saved. */
    'command.run': { input: LineInput & { workspaceId: string }; output: RunnerState }
    /** Saves a command, pinned when it is new, or the changes to the one with this `id`. */
    'command.save': { input: LineInput & { id?: string; name: string }; output: RunnerState }
    'command.remove': { input: { id: string }; output: RunnerState }
    /** Connections, breakpoints, and what is paused. */
    'debug.state': { output: DebugState }
    /** Saves an app to connect to, for every worktree of the project. `port` is as typed. */
    'debug.connection.save': { input: { id?: string; name: string; port: string }; output: DebugState }
    'debug.connection.remove': { input: { id: string }; output: DebugState }
    'debug.connect': { input: { id: string }; output: DebugState }
    /** The app drops its breakpoints and goes on. */
    'debug.disconnect': { input: { id: string }; output: DebugState }
    /** Connects from the focused worktree instead: its breakpoints then stop the app, and no longer those of the other. */
    'debug.worktree': { output: DebugState }
    /** Files for what is typed so far, from the worktree's folder. */
    'debug.files': { input: { text: string }; output: { paths: string[] } }
    /** Shows the file of a class in the Debug view. `text` is as typed: `OrderService:`. */
    'debug.file.open': { input: { text: string }; output: DebugState }
    /** `text` is as typed: `OrderService:42`. */
    'debug.breakpoint.add': { input: { text: string }; output: DebugState }
    'debug.breakpoint.set': { input: { id: string } & Partial<Pick<SavedBreakpoint, 'on' | 'pause'>>; output: DebugState }
    'debug.breakpoint.remove': { input: { id: string }; output: DebugState }
    'debug.breakpoint.open': { input: { id: string }; output: DebugState }
    /** Every breakpoint of the worktree. */
    'debug.breakpoints.remove': { output: DebugState }
    /** Nothing stops while they are muted; each one keeps being on or off. */
    'debug.breakpoints.mute': { input: { on: boolean }; output: DebugState }
    /** Shows a line of the stack of a paused thread, and its file. */
    'debug.select': { input: { thread: string; frame: number }; output: DebugState }
    /** What an object or an array holds. */
    'debug.children': { input: ObjectRef; output: { variables: Variable[] } }
    /** `thread` null: all that are paused. */
    'debug.resume': { input: { thread: string | null }; output: DebugState }
    /** `seenIn`: the file of the Debug view that asks. While the step stays in it, Orca has nothing to open. */
    'debug.step': { input: { thread: string; kind: StepKind; seenIn?: FileInput }; output: DebugState }
    /** Turns off the breakpoints that paused the thread, and lets go all that they paused. */
    'debug.skip': { input: { thread: string }; output: DebugState }
    /** Finds the file a Debug view shows, as Orca does not name it. Null when the worktree does not have it. */
    'code.open': { input: SourceId; output: CodeState | null }
    'code.state': { input: FileInput; output: CodeState }
    /**
     * What a chain of names pointed at on a line holds, such as `['order', 'total']`: only in the file of the line of the
     * stack shown, while it is paused. Null when it is no value there. Only reads.
     */
    'code.hover': { input: FileInput & { line: number; chain: string[] }; output: { variable: Variable | null } }
    /** Adds a breakpoint, or removes the one that is there. */
    'code.toggle': { input: FileInput & { line: number }; output: CodeState }
    /** Goes to a line in Orca's own editor. */
    'code.edit': { input: FileInput & { line: number }; output: { ok: true } }
  }
  interface PluginPanelEvents {
    /**
     * The status bar item was clicked: a panel that is already loaded shows the Frequent tab. 'running': an agent of the
     * focused worktree started a run; the panel only shows it when the person is not using it.
     */
    'panel.show': { tab: 'frequent' | 'debug' | 'running' }
    /** Posted to every open panel after any change to runs, pins or usage. Null when it is too big for a post: the panel then asks for it. */
    'runner.changed': RunnerState | null
    /** Posted when the app stops, loads the class of a breakpoint or ends. Null as above. */
    'debug.changed': DebugState | null
    /** Posted with it: each Debug view then asks for its file. */
    'code.changed': null
    /** Posted when a build tool answered or failed, and when Gradle is asked after a wait. */
    'tasks.changed': { buildId: string }
  }
}
