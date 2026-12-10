// The panel <-> worker contract, declared once: src/panel/store.ts and src/worker.ts both read it.
import type { BuildTimes } from './core/build-times'
import type { ViewRequest } from './core/filter'
import type { CommandHelp, RunAnswer, RunInput, RunnerState, ScanResult } from './core/types'

export type KeyInput = { key: string }

/** A Gradle command line as typed. Bare task names are those of `module` (its path without the first colon), when the editor was opened from one. */
export type LineInput = { buildId: string; module: string | null; line: string }

declare module 'orca' {
  interface PluginRequests {
    /** Scans the focused workspace for package.json scripts and Gradle builds; `ViewRequest` says which module tasks to send. */
    'scripts.scan': { input: ViewRequest; output: ScanResult }
    /** Runs, pins and the sections of the Frequent and Running tabs; runs whose terminal was closed are dropped. */
    'runner.state': { output: RunnerState }
    /** Runs a script in a new terminal, or focuses its terminal when it already runs. Orca only goes to the terminal when the script runs in the focused worktree. */
    'script.run': { input: RunInput; output: RunAnswer }
    'script.stop': { input: KeyInput; output: RunnerState }
    'script.restart': { input: KeyInput & { sure?: boolean }; output: RunAnswer }
    'script.focus': { input: KeyInput; output: RunnerState }
    'script.pin': { input: KeyInput & { pinned: boolean }; output: RunnerState }
    /** Forgets every run count. */
    'usage.clear': { output: RunnerState }
    /** The tab a panel that just loaded must show: 'frequent' when a click on the status bar opened it. */
    'panel.tab': { output: { tab: 'frequent' | null } }
    /** Asks Gradle again for every task of a build, in the background; `gradle.changed` follows. */
    'gradle.refresh': { input: { buildId: string }; output: { listing: boolean } }
    /** How long the project's Gradle builds took, from Gradle's logs; null while the setting is off. */
    'build.times': { output: BuildTimes | null }
    /** What the command editor shows for the line typed so far. Gradle is not asked. */
    'command.help': { input: LineInput & { cursor: number }; output: CommandHelp }
    /** Runs a line that is not saved. */
    'command.run': { input: LineInput & { workspaceId: string; sure?: boolean }; output: RunAnswer }
    /** Saves a command, pinned when it is new, or the changes to the one with this `id`. */
    'command.save': { input: LineInput & { id?: string; name: string }; output: RunnerState }
    'command.remove': { input: { id: string }; output: RunnerState }
  }
  interface PluginPanelEvents {
    /** The status bar item was clicked: a panel that is already loaded shows the Frequent tab. */
    'panel.show': { tab: 'frequent' }
    /** Posted to every open panel after any change to runs, pins or usage. */
    'runner.changed': RunnerState
    /** Posted when Gradle finished (or failed) listing a build's tasks. */
    'gradle.changed': { buildId: string }
  }
}
