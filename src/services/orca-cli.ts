// Shows the plugin's own panel and Debug view, and files at a line. Plugins have no call for these, but Orca's command line does, so
// the worker runs `orca plugin open` and `orca file open`, with no shell.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

// Orca starts every notification with the key, `jvm-builds.runner`, so the id is short. Others may use it too: the name tells.
const PLUGIN_ID = 'runner'
const PLUGIN_NAME = 'JVM Build Runner'
const PANEL_ID = 'builds'

/** It takes about a second; past this, something is wrong. */
const TIMEOUT_MS = 15_000

/** What the command line prints with --json. */
export type CliAnswer = { ok: boolean; result?: unknown; error?: { code: string; message: string } }
export type Cli = (args: string[]) => Promise<CliAnswer>

/**
 * The command line shipped with the Orca app that runs this worker, else the one on the PATH. On Linux it
 * is called orca-ide: there, `orca` is the screen reader of the desktop.
 */
export const cliPath = (appFile: string, platform: string, exists: (path: string) => boolean): string => {
  const app = appFile.replace(/[\\/][^\\/]*$/, '')
  if (platform === 'darwin') return [`${app}/../Resources/bin/orca`].find(exists) ?? 'orca'
  const name = platform === 'win32' ? 'orca.exe' : 'orca-ide'
  return [`${app}/resources/bin/${name}`].find(exists) ?? name
}

const runCli: Cli = (args) =>
  new Promise((resolve) => {
    const command = cliPath(process.execPath, process.platform, existsSync)
    execFile(command, [...args, '--json'], { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      // It prints its answer when it fails too.
      try {
        resolve(JSON.parse(String(stdout)) as CliAnswer)
      } catch {
        resolve({ ok: false, error: { code: 'no_answer', message: String(error ?? 'the Orca command line gave no answer') } })
      }
    })
  })

/** Opens a file of a worktree at a line, and goes there. Rejects with Orca's reason. */
export const createFileOpener =
  (cli: Cli = runCli) =>
  async (root: string, path: string, line: number): Promise<void> => {
    const answer = await cli(['file', 'open', `${root}/${path}`, '--line', String(line), '--worktree', `path:${root}`, '--focus'])
    if (!answer.ok) throw new Error(`Orca could not open ${path}: ${answer.error?.message ?? 'no reason given'}`)
  }

/** The key this plugin is installed under, if it is. */
const installedKey = ({ result }: CliAnswer): string | undefined =>
  ((result as { plugins?: { pluginKey: string; name: string }[] } | undefined)?.plugins ?? [])
    .find(({ pluginKey, name }) => pluginKey.endsWith(`.${PLUGIN_ID}`) && name === PLUGIN_NAME)?.pluginKey

/** Opens something of this plugin, `what`, or rejects with Orca's reason. */
const createOpener = (cli: Cli) => {
  // A plugin is not told its key: `local.<id>` from a folder, `<owner>.<id>` once installed.
  let key = `local.${PLUGIN_ID}`
  return async (what: string, ...args: string[]): Promise<void> => {
    const open = (): Promise<CliAnswer> => cli(['plugin', 'open', key, ...args])
    let answer = await open()
    if (answer.error?.code === 'plugin_not_found') {
      const installed = installedKey(await cli(['plugin', 'list']))
      if (installed) {
        key = installed
        answer = await open()
      }
    }
    if (!answer.ok) throw new Error(`Orca could not show ${what}: ${answer.error?.message ?? 'no reason given'}`)
  }
}

/** Opens the panel in Orca's sidebar. */
export const createPanelOpener = (cli: Cli = runCli): (() => Promise<void>) => {
  const open = createOpener(cli)
  // Clicks while it opens wait for the same answer.
  let opening: Promise<void> | undefined
  return () => (opening ??= open('the panel', '--panel', PANEL_ID).finally(() => (opening = undefined)))
}

/** Opens a file of a worktree in the Debug view. The view asks the worker for the line. */
export const createCodeOpener = (cli: Cli = runCli): ((root: string, path: string) => Promise<void>) => {
  const open = createOpener(cli)
  return (root, path) => open(`the Debug view of ${path}`, '--editor', `${root}/${path}`)
}
