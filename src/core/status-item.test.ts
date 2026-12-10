import { assert, test } from 'orca/testing'
import { statusItem } from './status-item'
import type { RunEntry } from './types'

const run = (script: string, exitCode?: number, gradle = true): RunEntry => ({
  id: 'run00001', key: script, projectPath: 'p', projectName: gradle ? ':app' : 'web', script, tool: gradle ? 'gradle' : 'npm',
  ...(gradle ? { gradle: { buildId: '/b', taskPrefix: ':app:', wrapperDir: null } } : {}),
  terminalId: 't', workspaceId: 'w', command: 'x', startedAt: 0, ...(exitCode === undefined ? {} : { finishedAt: 27_000, exitCode })
})

test('names the script that runs, counts several, whatever ended before', () => {
  const failed = run('lint', 1)
  assert.deepEqual(statusItem([run('deploy'), failed], failed, 'always'), {
    visible: true, text: ':app:deploy', icon: 'refresh', tone: 'accent', tooltip: 'Running: :app:deploy'
  })
  assert.deepEqual(statusItem([run('deploy'), run('dev', undefined, false)], null, 'always'), {
    visible: true, text: '2 running', icon: 'refresh', tone: 'accent', tooltip: 'Running: :app:deploy, dev (web)'
  })
  const long = statusItem([run('clean build -x test --offline --info --stacktrace')], null, 'always')
  assert.ok(long.visible && long.text.length === 48 && long.text.endsWith('…'))
})

test('a command of several steps: its name and where it is', () => {
  const reset = { ...run('@reset0001'), title: 'Reset DB and deploy', line: ':m:seedDB && :m:deployToStaging', gradle: { buildId: '/b', taskPrefix: '', wrapperDir: null } }
  const text = (step?: number) => {
    const item = statusItem([{ ...reset, ...(step === undefined ? {} : { step }) }], null, 'always')
    return item.visible && item.text
  }
  assert.equal(text(), 'Reset DB and deploy · 1/2 seedDB')
  assert.equal(text(1), 'Reset DB and deploy · 2/2 deployToStaging')
})

test('otherwise only an icon, red until a failure was looked at', () => {
  const idle = { visible: true, text: '', icon: 'play' }
  assert.deepEqual(statusItem([], null, 'always'), { ...idle, tone: 'neutral', tooltip: 'Frequent scripts' })
  assert.deepEqual(statusItem([], run('deploy', 0), 'always'), { ...idle, tone: 'neutral', tooltip: 'Frequent scripts. Last run: :app:deploy finished in 27s' })
  assert.deepEqual(statusItem([], run('deploy', 130), 'always'), { ...idle, tone: 'neutral', tooltip: 'Frequent scripts. Last run: :app:deploy was stopped after 27s' })
  const failed = { ...idle, tone: 'danger', tooltip: 'Frequent scripts. Last run: :app:deploy failed (exit code 1) after 27s' }
  assert.deepEqual(statusItem([], run('deploy', 1), 'always'), failed)
  assert.deepEqual(statusItem([], { ...run('deploy', 1), seen: true }, 'always'), { ...failed, tone: 'neutral' })
})

test('the setting hides it, always or while nothing runs', () => {
  assert.equal(statusItem([run('deploy')], null, 'never').visible, false)
  assert.equal(statusItem([run('deploy')], null, 'running').visible, true)
  assert.equal(statusItem([], run('deploy', 1), 'running').visible, false)
})
