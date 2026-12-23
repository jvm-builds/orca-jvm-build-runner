// The plugin's settings, checked and with their defaults.
import type { OrcaWorkerApi } from 'orca/worker'
import { isShellSyntax } from '../core/build-command'
import { DAYS } from '../core/build-times'
import { scanWords } from '../core/command-line'
import { isNotifyWhen } from '../core/run-status'
import { isShowWhen } from '../core/status-item'

const clampInt = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** How a build tool is started. `local` is its installation, `args` go with every run: written like a typed command. */
const toolSettings = (distribution: unknown, local: unknown, args: unknown) =>
  ({ distribution: distribution === 'local' ? 'local' : 'wrapper', local: text(local), args: scanWords(text(args)).words.map((word) => word.text) }) as const

export const readSettings = async (orca: OrcaWorkerApi) => {
  const settings = await orca.settings.get()
  return {
    shell: isShellSyntax(settings.shellSyntax) ? settings.shellSyntax : 'posix',
    notify: isNotifyWhen(settings.notifyOnFinish) ? settings.notifyOnFinish : 'always',
    statusBar: isShowWhen(settings.showInStatusBar) ? settings.showInStatusBar : 'always',
    buildTimes: settings.trackBuildTimes === true,
    buildTimesDays: clampInt(settings.buildTimesDays, DAYS.min, DAYS.max, DAYS.normal),
    gradle: toolSettings(settings.gradleDistribution, settings.gradleLocalPath, settings.gradleArgs),
    maven: toolSettings(settings.mavenDistribution, settings.mavenLocalPath, settings.mavenArgs),
    autoList: settings.listGradleTasks !== false,
    compareContent: settings.compareContent === true,
    alsoMake: settings.mavenAlsoMake !== false,
    depth: clampInt(settings.scanDepth, 0, 4, 2),
    agents: settings.agentsRunTasks !== false,
    /** Agents run Gradle and Maven only through the plugin: it does nothing while `agents` is off. */
    agentsOnly: settings.agentsRunTasks !== false && settings.agentsOnlyThroughPlugin === true,
    debugShowTab: settings.debugShowTab !== false,
    /** The panel shows its Running tab when an agent of the worktree the person is in starts a run. */
    agentsShowRunning: settings.agentsShowRunning === true,
    /** The agent "Ask an agent to fix" starts. */
    fixWith: text(settings.agentsFixWith) || 'claude',
    frequentLimit: clampInt(settings.frequentlyRunCount, 0, 20, 5)
  } as const
}

export type Settings = Awaited<ReturnType<typeof readSettings>>
