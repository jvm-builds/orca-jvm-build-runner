// Knowing when a run ends, and how. Orca has no "command finished" event for plugins, so the line typed
// into the terminal saves the command's exit code to a small file, which the worker looks for
// (services/exit-files.ts). Nothing is read from the terminal.
import { powershellQuote, shellQuote } from './build-command'
import { stepsOf } from './command-line'
import type { RunEntry, ShellSyntax } from './types'

/** The exit code of a run the person interrupted (Ctrl+C), as shells report it. */
export const STOPPED_EXIT_CODE = 130

/** What Windows programs end with on Ctrl+C (STATUS_CONTROL_C_EXIT), signed and unsigned. */
const WINDOWS_CTRL_C = [-1073741510, 3221225786]

/**
 * The command, wrapped so that its exit code lands in `exitFile` however it ends.
 * POSIX: a subshell whose EXIT trap writes `$?`. Without the second trap, Ctrl+C would save the status
 * of the last command that completed, often 0: a stopped build would look like a successful one.
 * PowerShell: `finally` also runs on Ctrl+C, and the code stays 130 unless the command got to its end.
 */
export const withExitFile = (command: string, exitFile: string, shell: ShellSyntax): string =>
  shell === 'powershell'
    ? `& { $code = ${STOPPED_EXIT_CODE}; try { $global:LASTEXITCODE = 0; ${command}; $code = $LASTEXITCODE } catch { $code = 1; throw } ` +
      `finally { [IO.File]::WriteAllText(${powershellQuote(exitFile)}, "$code") } }`
    : `( trap ${shellQuote(`echo $? >| ${shellQuote(exitFile)}`)} EXIT; trap 'exit ${STOPPED_EXIT_CODE}' INT TERM HUP; ${command} )`

/** The exit code an exit file holds, or null when it is not (completely) written yet. */
export const parseExitCode = (text: string): number | null => (/^\s*-?\d{1,10}\s*$/.test(text) ? Number(text) : null)

export type Outcome = 'success' | 'failure' | 'stopped'

export const isFinished = (run: RunEntry): boolean => run.finishedAt !== undefined

/** How a run ended, or null while it runs. */
export const outcomeOf = (run: RunEntry): Outcome | null => {
  if (!isFinished(run)) return null
  if (run.exitCode === 0) return 'success'
  return run.exitCode === STOPPED_EXIT_CODE || WINDOWS_CTRL_C.includes(run.exitCode ?? 1) ? 'stopped' : 'failure'
}

/** 850 ms -> "1s", 133000 -> "2m 13s", 3720000 -> "1h 2m". */
export const formatDuration = (ms: number): string => {
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** How long a finished run took. */
export const durationOf = (run: RunEntry): string => formatDuration((run.finishedAt ?? run.startedAt) - run.startedAt)

/** A run by its name. A module's tasks name the module too, the way the tool writes it: ":app:test", "test @ shop-app". */
export const nameOf = ({ tool, target, projectName, script, title }: Pick<RunEntry, 'tool' | 'target' | 'projectName' | 'script' | 'title'>): string =>
  title ?? (!target.module ? script : tool === 'gradle' ? `:${target.module}:${script}` : `${script} @ ${projectName}`)

/** Where a failed run ended, when it had several steps: " at step 1 of 2, :orders:seedDB". */
const failedStep = ({ line, step = 0 }: RunEntry): string => {
  const steps = line ? stepsOf(line) : []
  return steps.length > 1 ? ` at step ${step + 1} of ${steps.length}, ${steps[step]?.join(' ')}` : ''
}

/** What the setting "Notify when a task finishes" allows. */
export type NotifyWhen = 'always' | 'failures' | 'never'

export const isNotifyWhen = (value: unknown): value is NotifyWhen => value === 'always' || value === 'failures' || value === 'never'

/**
 * The desktop notification for a finished run, or null when there is none: the setting says so, or the
 * person stopped it. Orca puts the plugin's id before the title, so the title is kept short.
 */
export const finishNotice = (run: RunEntry, when: NotifyWhen): { title: string; body: string } | null => {
  const outcome = outcomeOf(run)
  if (outcome === null || outcome === 'stopped' || when === 'never') return null
  if (outcome === 'success' && when === 'failures') return null
  const name = nameOf(run)
  const place = run.target.module || run.line ? '' : ` · ${run.projectName}`
  return outcome === 'success'
    ? { title: `✅ ${name}`, body: `Finished in ${durationOf(run)}${place}` }
    : { title: `❌ ${name}`, body: `Failed${failedStep(run)} (exit code ${run.exitCode}) after ${durationOf(run)}${place}` }
}
