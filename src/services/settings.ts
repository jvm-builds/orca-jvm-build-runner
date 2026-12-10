// The plugin's settings, checked and with their defaults.
import type { OrcaWorkerApi } from 'orca/worker'
import { DAYS } from '../core/build-times'
import { isShellSyntax } from '../core/gradle-command'
import { isNotifyWhen } from '../core/run-status'
import { isShowWhen } from '../core/status-item'

const clampInt = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

export const readSettings = async (orca: OrcaWorkerApi) => {
  const settings = await orca.settings.get()
  return {
    shell: isShellSyntax(settings.shellSyntax) ? settings.shellSyntax : 'posix',
    notify: isNotifyWhen(settings.notifyOnFinish) ? settings.notifyOnFinish : 'always',
    statusBar: isShowWhen(settings.showInStatusBar) ? settings.showInStatusBar : 'always',
    buildTimes: settings.trackBuildTimes === true,
    buildTimesDays: clampInt(settings.buildTimesDays, DAYS.min, DAYS.max, DAYS.normal),
    distribution: settings.gradleDistribution === 'local' ? 'local' : 'wrapper',
    localGradle: text(settings.gradleLocalPath),
    extraArgs: text(settings.gradleArgs),
    depth: clampInt(settings.scanDepth, 0, 4, 2),
    frequentLimit: clampInt(settings.frequentlyRunCount, 0, 20, 5)
  } as const
}

export type Settings = Awaited<ReturnType<typeof readSettings>>
