import { assert, test } from 'orca/testing'
import type { RunnerState, ScanResult } from '../core/types'
import { createStore, type PanelState } from './store'

const SCAN: ScanResult = {
  workspace: { id: 'ws-1', name: 'repo', path: '/repo' },
  notice: null,
  builds: [],
  projects: [{ name: 'web', path: '/repo/web', relPath: 'web', packageManager: 'pnpm', scripts: [{ name: 'dev', command: 'vite' }] }]
}
const EMPTY: RunnerState = { runs: [], pins: [], sections: [] }
const RUNNING: RunnerState = {
  ...EMPTY,
  runs: [{ id: 'run00001', tool: 'pnpm', key: '/repo/web::dev', projectPath: '/repo/web', projectName: 'web', script: 'dev', terminalId: 't1', workspaceId: 'ws-1', command: 'x', startedAt: 1 }]
}

/** A fake worker bridge that records requests. */
const fakeBridge = (answers: Record<string, unknown>) => {
  const calls: [string, unknown][] = []
  const request = (async (name: string, input?: unknown) => {
    calls.push([name, input])
    const answer = answers[name]
    if (answer instanceof Error) throw answer
    return answer
  }) as never
  return { calls, request }
}

test('refresh loads the scan and runner state', async () => {
  const { request } = fakeBridge({ 'scripts.scan': SCAN, 'runner.state': EMPTY })
  const seen: PanelState[] = []
  const store = createStore(request, (s) => seen.push(s))
  await store.refresh()
  assert.equal(store.get().loading, false)
  assert.equal(store.get().scan?.projects.length, 1)
  assert.ok(seen.length > 0)
})

test('row click runs an idle script and focuses a running one', async () => {
  const { calls, request } = fakeBridge({ 'scripts.scan': SCAN, 'runner.state': EMPTY, 'script.run': RUNNING, 'script.focus': RUNNING })
  const store = createStore(request, () => {})
  await store.refresh()
  await store.activate('/repo/web::dev', '/repo/web', 'dev')
  assert.deepEqual(calls.at(-1), ['script.run', { workspaceId: 'ws-1', projectPath: '/repo/web', projectName: 'web', packageManager: 'pnpm', script: 'dev' }])
  await store.activate('/repo/web::dev', '/repo/web', 'dev')
  assert.deepEqual(calls.at(-1), ['script.focus', { key: '/repo/web::dev' }])
})

test('a section row runs in the worktree it is listed under', async () => {
  const row = { key: 'gradle:/fix|:app::deploy', workspaceId: 'ws-2', projectPath: 'gradle:/fix|:app', projectName: ':app', packageManager: 'gradle' as const, gradle: { buildId: '/fix', taskPrefix: ':app:' }, script: 'deploy' }
  const shown = { ...row, command: 'gradlew :app:deploy', place: '', count: 2, pinned: true }
  const listed: RunnerState = { ...EMPTY, sections: [{ name: 'fix', path: '/fix', hint: '', current: false, rows: [shown] }] }
  const { calls, request } = fakeBridge({ 'scripts.scan': SCAN, 'runner.state': listed, 'script.run': listed })
  const store = createStore(request, () => {})
  await store.refresh()
  await store.runRow(row.key)
  const { key: _key, ...input } = row
  assert.deepEqual(calls.at(-1), ['script.run', input])
  const before = calls.length
  await store.runRow('gone')
  assert.equal(calls.length, before)
})

test('a run that must be confirmed waits for a second click, which a double click is not', async () => {
  const answers: Record<string, unknown> = { 'scripts.scan': SCAN, 'runner.state': EMPTY, 'script.run': { ...EMPTY, ask: true } }
  const { calls, request } = fakeBridge(answers)
  let now = 1000
  const store = createStore(request, () => {}, () => now)
  await store.refresh()
  const runs = () => calls.filter(([name]) => name === 'script.run').map(([, input]) => (input as { sure?: boolean }).sure)
  await store.run('/repo/web', 'dev')
  assert.equal(store.get().asking, '/repo/web::dev')
  now += 200
  await store.run('/repo/web', 'dev')
  assert.deepEqual(runs(), [undefined])
  now += 1000
  answers['script.run'] = RUNNING
  await store.run('/repo/web', 'dev')
  assert.deepEqual(runs(), [undefined, true])
  assert.equal(store.get().asking, null)
  assert.deepEqual(store.get().runner, RUNNING)
  // A restart asks the same way.
  answers['script.restart'] = { ...RUNNING, ask: true }
  await store.restart('/repo/web::dev')
  now += 1000
  answers['script.restart'] = RUNNING
  await store.restart('/repo/web::dev')
  assert.deepEqual(calls.filter(([name]) => name === 'script.restart').map(([, input]) => input), [{ key: '/repo/web::dev' }, { key: '/repo/web::dev', sure: true }])
})

test('a saved command is deleted by the second click; a click elsewhere starts over', async () => {
  const { calls, request } = fakeBridge({ 'scripts.scan': SCAN, 'runner.state': EMPTY, 'command.remove': EMPTY, 'script.run': EMPTY })
  let now = 1000
  const store = createStore(request, () => {}, () => now)
  await store.refresh()
  const removals = () => calls.filter(([name]) => name === 'command.remove').length
  await store.removeCommand('reset0001')
  assert.equal(store.get().asking, 'remove:reset0001')
  now += 1000
  await store.run('/repo/web', 'dev')
  assert.equal(store.get().asking, null)
  await store.removeCommand('reset0001')
  assert.equal(removals(), 0)
  now += 1000
  await store.removeCommand('reset0001')
  assert.equal(removals(), 1)
  assert.equal(calls.at(-1)?.[0], 'runner.state', 'the list is read again')
})

test('build times: kept up to date, dropped when the setting goes off, and never an error of the panel', async () => {
  const times = { today: { you: 1, claude: 0 }, days: 7, total: { you: 1, claude: 0 }, worktrees: [] }
  const answers: Record<string, unknown> = { 'build.times': null }
  let paints = 0
  const store = createStore(fakeBridge(answers).request, () => paints++)
  await store.loadTimes()
  assert.equal(paints, 0, 'off, nothing is drawn for it')
  answers['build.times'] = times
  await store.loadTimes()
  assert.deepEqual(store.get().times, times)
  answers['build.times'] = new Error('worker down')
  await store.loadTimes()
  assert.deepEqual([store.get().times, store.get().error], [null, null])
})

test('showing a tab clears the search', () => {
  const store = createStore(fakeBridge({}).request, () => {})
  store.setQuery('depl')
  store.show('frequent')
  assert.deepEqual([store.get().tab, store.get().query], ['frequent', ''])
})

test('a failed request shows its message', async () => {
  const { request } = fakeBridge({ 'scripts.scan': new Error('worker down'), 'runner.state': EMPTY })
  const store = createStore(request, () => {})
  await store.refresh()
  assert.equal(store.get().error, 'worker down')
})

test('toggles collapsed projects', () => {
  const store = createStore(fakeBridge({}).request, () => {})
  store.toggleProject('/a')
  assert.deepEqual(store.get().collapsed, ['/a'])
  store.toggleProject('/a')
  assert.deepEqual(store.get().collapsed, [])
})

test('scans ask for open Gradle modules and the search; only a refresh scans again', async () => {
  const { calls, request } = fakeBridge({ 'scripts.scan': SCAN, 'runner.state': EMPTY })
  const store = createStore(request, () => {})
  await store.refresh()
  calls.length = 0
  await store.toggleProject('gradle:/b|:orders')
  store.setQuery(' depl ')
  await store.refilter()
  assert.deepEqual(calls.splice(0), [
    ['scripts.scan', { open: ['gradle:/b|:orders'], query: '', sameScanOf: 'ws-1' }],
    ['scripts.scan', { open: ['gradle:/b|:orders'], query: 'depl', sameScanOf: 'ws-1' }]
  ])
  // Typing while a scan is on its way: the workspace may have changed, so the last scan cannot answer.
  await Promise.all([store.refresh(), store.refilter()])
  assert.deepEqual(calls.filter(([name]) => name === 'scripts.scan').map(([, input]) => input), [
    { open: ['gradle:/b|:orders'], query: 'depl' },
    { open: ['gradle:/b|:orders'], query: 'depl' }
  ])
})
