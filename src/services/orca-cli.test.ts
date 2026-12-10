import { assert, test } from 'orca/testing'
import { cliPath, createPanelOpener, type CliAnswer } from './orca-cli'

test('uses the command line shipped with the app, under its name on each system', () => {
  const all = () => true
  assert.equal(cliPath('C:/Orca/Orca.exe', 'win32', all), 'C:/Orca/resources/bin/orca.exe')
  assert.equal(cliPath('/Applications/Orca.app/Contents/MacOS/Orca', 'darwin', all), '/Applications/Orca.app/Contents/MacOS/../Resources/bin/orca')
  assert.equal(cliPath('/opt/Orca/orca', 'linux', all), '/opt/Orca/resources/bin/orca-ide')
  const none = () => false
  assert.deepEqual(['win32', 'darwin', 'linux'].map((platform) => cliPath('/x/y', platform, none)), ['orca.exe', 'orca', 'orca-ide'])
})

/** A command line that knows one plugin key, and records what it was asked. */
const fakeCli = (known: string) => {
  const asked: string[] = []
  const cli = async (args: string[]): Promise<CliAnswer> => {
    asked.push(args.join(' '))
    if (args[1] === 'list') return { ok: true, result: { plugins: [{ pluginKey: 'acme.other' }, { pluginKey: known }] } }
    return args[2] === known ? { ok: true } : { ok: false, error: { code: 'plugin_not_found', message: 'not loaded' } }
  }
  return { asked, cli }
}

test('opens the panel; several clicks at once open it once', async () => {
  const { asked, cli } = fakeCli('local.workspace-script-runner')
  const open = createPanelOpener(cli)
  await Promise.all([open(), open(), open()])
  assert.deepEqual(asked, ['plugin open local.workspace-script-runner --panel scripts'])
  await open()
  assert.equal(asked.length, 2)
})

test('looks its key up once when the plugin is installed under another', async () => {
  const { asked, cli } = fakeCli('duknd.workspace-script-runner')
  const open = createPanelOpener(cli)
  await open()
  await open()
  assert.deepEqual(asked.map((line) => line.split(' ').slice(1, 3).join(' ')), [
    'open local.workspace-script-runner', 'list', 'open duknd.workspace-script-runner', 'open duknd.workspace-script-runner'
  ])
})

test("says Orca's reason when it cannot", async () => {
  const open = createPanelOpener(async () => ({ ok: false, error: { code: 'no_workspace', message: 'Open a workspace first.' } }))
  await assert.rejects(open, /Open a workspace first/)
  await assert.rejects(createPanelOpener(fakeCli('acme.else').cli), /not loaded/)
})
