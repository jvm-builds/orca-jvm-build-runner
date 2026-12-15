// What Orca's status bar shows: which tasks run. Otherwise only the icon that opens the Frequent tab,
// red while a failure was not looked at.
import { afterFailed, durationOf, isFinished, nameOf, outcomeOf, whereOf } from './run-status'
import type { LastRun, RunEntry } from './types'

/** What the setting "Show in status bar" allows. */
export type ShowWhen = 'always' | 'running' | 'never'

export const isShowWhen = (value: unknown): value is ShowWhen => value === 'always' || value === 'running' || value === 'never'

export type StatusItem =
  | { visible: false }
  | { visible: true; text: string; icon: 'play' | 'refresh'; tone: 'neutral' | 'accent' | 'danger'; tooltip: string }

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** A run and where it runs, unless its name says so already. */
const fullName = (run: RunEntry): string => (run.target.module || run.line ? nameOf(run) : `${run.script} (${run.projectName})`)

/** The only task that runs, and its step when it has several. */
const oneRunning = (run: RunEntry): string => {
  const progress = whereOf(run)
  return progress ? `${clip(fullName(run), 24)} · ${clip(progress, 34)}` : clip(fullName(run), 48)
}

const endText = (run: RunEntry): string =>
  ({ success: `finished in ${durationOf(run)}`, stopped: `was stopped after ${durationOf(run)}`, failure: `failed (exit code ${run.exitCode}) after ${durationOf(run)}` })[outcomeOf(run) ?? 'success'] +
  (afterFailed(run) ? `; its after command failed (exit code ${run.afterCode})` : '')

/** `last` is the newest finished run, kept when its terminal is closed. */
export const statusItem = (runs: readonly RunEntry[], last: LastRun | null, when: ShowWhen): StatusItem => {
  const running = runs.filter((run) => !isFinished(run))
  if (when === 'never' || (when === 'running' && running.length === 0)) return { visible: false }
  if (running.length > 0) {
    const text = running.length === 1 ? oneRunning(running[0]) : `${running.length} running`
    return { visible: true, text, icon: 'refresh', tone: 'accent', tooltip: clip(`Running: ${running.map(fullName).join(', ')}`, 200) }
  }
  const failed = last !== null && (outcomeOf(last) === 'failure' || afterFailed(last)) && !last.seen
  const tooltip = last ? `Frequent tasks. Last run: ${clip(fullName(last), 120)} ${endText(last)}` : 'Frequent tasks'
  return { visible: true, text: '', icon: 'play', tone: failed ? 'danger' : 'neutral', tooltip }
}
