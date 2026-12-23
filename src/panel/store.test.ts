import { assert, test } from 'orca/testing'
import type { RunnerState, ScanResult } from '../core/types'
import { createStore, groupId, isBuildOpen, isGroupOpen, isTasksOpen, tasksNodeId, type PanelState } from './store'

const WEB = 'gradle:/repo|:web'
const SCAN: ScanResult = {
  workspace: { id: 'ws-1', name: 'repo', path: '/repo' },
  notice: null,
  builds: [],
  projects: [{ name: ':web', path: WEB, relPath: 'web', tool: 'gradle', target: { buildId: 'gradle:/repo', module: 'web' }, scripts: [{ name: 'dev', command: 'gradlew :web:dev' }] }]
}
const EMPTY: RunnerState = { runs: [], pins: [], hooks: [], sections: [] }
const RUNNING: RunnerState = {
  ...EMPTY,
  runs: [{ id: 'run00001', tool: 'gradle', target: { buildId: 'gradle:/repo', module: 'web' }, key: `${WEB}::dev`, projectPath: WEB, projectName: ':web', script: 'dev', terminalId: 't1', workspaceId: 'ws-1', command: 'x', startedAt: 1 }]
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

const BUILD = { tool: 'gradle' as const, relPath: '.', wrapperDir: '/repo', missing: [], tasks: 'files' as const, stale: false, error: null, listedAt: null, auto: 'on' as const, due: true }
const BUILDS: ScanResult = {
  ...SCAN,
  builds: [
    { ...BUILD, id: 'gradle:/repo', name: 'repo', moduleCount: 1 },
    { ...BUILD, id: 'gradle:/repo/big', name: 'big', moduleCount: 40 },
    { ...BUILD, id: 'gradle:/repo/done', name: 'done', moduleCount: 1, tasks: 'listed', listedAt: 1, due: false }
  ]
}

test('only builds the person sees open load by themselves', async () => {
  const { calls, request } = fakeBridge({ 'scripts.scan': BUILDS, 'runner.state': EMPTY, 'tasks.load': { queued: false } })
  let shown = false
  const store = createStore(request, () => {}, Date.now, () => shown)
  const loads = () => calls.filter(([name]) => name === 'tasks.load').map(([, input]) => input)
  await store.refresh()
  assert.deepEqual(loads(), [], 'the panel is hidden')
  shown = true
  store.setTab('frequent')
  await store.loadOpen()
  assert.deepEqual(loads(), [], 'another tab')
  store.setTab('all')
  store.setQuery('deploy')
  await store.loadOpen()
  assert.deepEqual(loads(), [{ buildIds: ['gradle:/repo'], asked: false }], 'a search does not open the big one')
  await store.toggleProject('gradle:/repo/big')
  assert.deepEqual(loads()[1], { buildIds: ['gradle:/repo', 'gradle:/repo/big'], asked: false })
})

test('a search can load the builds it knows little of', async () => {
  const answers = { 'scripts.scan': BUILDS, 'runner.state': EMPTY, 'tasks.load': { queued: false } }
  const { calls, request } = fakeBridge(answers)
  const store = createStore(request, () => {}, Date.now, () => false)
  await store.refresh()
  await store.loadSearched()
  assert.deepEqual(calls.at(-1), ['tasks.load', { buildIds: ['gradle:/repo', 'gradle:/repo/big'], asked: true }])
})

test('row click runs an idle task and focuses a running one', async () => {
  const { calls, request } = fakeBridge({ 'scripts.scan': SCAN, 'runner.state': EMPTY, 'script.run': RUNNING, 'script.focus': RUNNING })
  const store = createStore(request, () => {})
  await store.refresh()
  await store.activate(`${WEB}::dev`, WEB, 'dev')
  assert.deepEqual(calls.at(-1), ['script.run', { workspaceId: 'ws-1', projectPath: WEB, projectName: ':web', tool: 'gradle', script: 'dev', target: { buildId: 'gradle:/repo', module: 'web' } }])
  await store.activate(`${WEB}::dev`, WEB, 'dev')
  assert.deepEqual(calls.at(-1), ['script.focus', { key: `${WEB}::dev` }])
})

test('a section row runs in the worktree it is listed under', async () => {
  const row = { key: 'gradle:/fix|:app::deploy', workspaceId: 'ws-2', projectPath: 'gradle:/fix|:app', projectName: ':app', tool: 'gradle' as const, target: { buildId: 'gradle:/fix', module: 'app' }, script: 'deploy' }
  const shown = { ...row, command: 'gradlew :app:deploy', place: '', count: 2, pinned: true }
  const listed: RunnerState = { ...EMPTY, sections: [{ name: 'fix', path: '/fix', hint: '', current: false, builds: [], rows: [shown] }] }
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

test('a saved command is deleted by the second click; a click elsewhere starts over', async () => {
  const { calls, request } = fakeBridge({ 'scripts.scan': SCAN, 'runner.state': EMPTY, 'command.remove': EMPTY, 'script.run': EMPTY })
  let now = 1000
  const store = createStore(request, () => {}, () => now)
  await store.refresh()
  const removals = () => calls.filter(([name]) => name === 'command.remove').length
  await store.removeCommand('reset0001')
  assert.equal(store.get().asking, 'reset0001')
  now += 1000
  await store.run(WEB, 'dev')
  assert.equal(store.get().asking, null)
  await store.removeCommand('reset0001')
  assert.equal(removals(), 0)
  now += 200
  await store.removeCommand('reset0001')
  assert.equal(removals(), 0, 'a double click is no second thought')
  now += 1000
  await store.removeCommand('reset0001')
  assert.deepEqual([removals(), store.get().asking], [1, null])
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

test('task groups start closed; open and close all apply to those not shown yet, and ask the worker nothing', () => {
  const { calls, request } = fakeBridge({})
  const store = createStore(request, () => {})
  const build = groupId('gradle:/repo', 'build')
  const later = groupId(WEB, 'verification')
  assert.ok(!isGroupOpen(store.get(), build))
  store.toggleGroup(build)
  assert.ok(isGroupOpen(store.get(), build))
  store.setGroupsOpen(true)
  assert.ok(isGroupOpen(store.get(), build) && isGroupOpen(store.get(), later), 'a module opened later shows its groups open')
  store.toggleGroup(later)
  assert.ok(!isGroupOpen(store.get(), later))
  store.setGroupsOpen(false)
  assert.ok(!isGroupOpen(store.get(), build) && !isGroupOpen(store.get(), later), 'groups flipped by hand follow too')
  assert.deepEqual(calls, [])
})

test('open all opens builds, Tasks and groups, and loads the builds that are due; close all closes everything and asks nothing', async () => {
  const build = (id: string, moduleCount: number, due: boolean) => ({ id, tool: 'gradle' as const, name: id, relPath: '.', wrapperDir: '/repo', moduleCount, tasks: 'files' as const, missing: [], stale: false, auto: 'on' as const, due, error: null, listedAt: null })
  const big = build('gradle:/repo', 20, true)
  const small = build('gradle:/small', 2, false)
  const { calls, request } = fakeBridge({ 'scripts.scan': { ...SCAN, builds: [big, small] }, 'runner.state': EMPTY, 'tasks.load': { queued: false } })
  const store = createStore(request, () => {})
  await store.refresh()
  await store.toggleProject(WEB)
  const tasks = tasksNodeId(big.id)
  assert.ok(!isBuildOpen(store.get(), big) && isBuildOpen(store.get(), small), 'by their size until then')
  calls.length = 0

  await store.setGroupsOpen(true)
  assert.ok(isBuildOpen(store.get(), big) && isBuildOpen(store.get(), small))
  assert.ok(isTasksOpen(store.get(), big.id) && isGroupOpen(store.get(), groupId(WEB, 'build')))
  assert.deepEqual(store.get().collapsed, [WEB], 'the open module stays open, and no other opens')
  assert.deepEqual(calls, [['tasks.load', { buildIds: [big.id], asked: false }]], 'as if the person had opened it')

  calls.length = 0
  await store.setGroupsOpen(false)
  assert.ok(!isBuildOpen(store.get(), big) && !isBuildOpen(store.get(), small) && !isTasksOpen(store.get(), big.id))
  assert.deepEqual(store.get().collapsed, [], 'the module is closed too')
  assert.ok(!isTasksOpen(store.get(), 'gradle:/later') && !isBuildOpen(store.get(), { id: 'gradle:/later', moduleCount: 1 }), 'also what shows later')
  assert.deepEqual(calls, [])
  await store.toggleProject(tasks)
  assert.ok(isTasksOpen(store.get(), big.id), 'one opened by hand')
})

test('scans ask for open modules and the search; only a refresh scans again', async () => {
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

test('the folder before and after commands run from: that of the row\'s worktree', async () => {
  const row = { workspaceId: 'ws-2', key: 'gradle:/other|:web::dev', projectPath: 'gradle:/other|:web', projectName: ':web', script: 'dev', tool: 'gradle' as const, target: { buildId: 'gradle:/other', module: 'web' }, command: 'x', place: '', count: 1, pinned: true }
  const section = { name: 'other', path: '/other', hint: '', current: false, rows: [row] }
  const workspace = { id: 'ws-1', name: 'shop', path: '/shop' }
  const { request } = fakeBridge({ 'scripts.scan': { workspace, projects: [], builds: [], notice: null }, 'runner.state': { ...EMPTY, sections: [section] } })
  const store = createStore(request, () => undefined)
  assert.equal(store.folderOf(row.key), '', 'nothing scanned yet')
  await store.refresh()
  assert.equal(store.folderOf(row.key), '/other')
  assert.equal(store.folderOf('gradle:/shop|:web::dev'), '/shop')
})

test('the run options editor: opens under a row with all it saved, closes once saved, keeps a refusal to show', async () => {
  const key = `${WEB}::dev`
  const hooks = { before: 'up', after: 'down', always: true, env: [{ name: 'DB_URL', value: 'jdbc:h2:mem' }], profiles: 'dev', jvm: '-Xmx1g', args: '--port=1' }
  const saved: RunnerState = { ...EMPTY, hooks: [{ key, ...hooks }] }
  const { calls, request } = fakeBridge({ 'hooks.save': saved })
  const store = createStore(request, () => undefined)
  store.showHooks(key)
  assert.equal(await store.saveHooks(key, hooks), null)
  assert.deepEqual(calls.at(-1), ['hooks.save', { key, ...hooks }])
  assert.equal(store.get().hooksAt, null)
  assert.deepEqual(store.hooksOf(key), hooks)
  assert.equal(store.hooksOf(`${WEB}::other`), undefined)

  const refusing = createStore(fakeBridge({ 'hooks.save': new Error('Write the before command on one line') }).request, () => undefined)
  refusing.showHooks(key)
  assert.equal(await refusing.saveHooks(key, hooks), 'Write the before command on one line')
  assert.equal(refusing.get().hooksAt, key)
})

test('a double click on Connect does not disconnect', async () => {
  const { calls, request } = fakeBridge({})
  let time = 10_000
  const store = createStore(request, () => undefined, () => time)
  void store.debug.connect('c1')
  time += 200
  await store.debug.disconnect('c1')
  assert.deepEqual(calls.map(([name]) => name), ['debug.connect'])
  time += 1000
  await store.debug.disconnect('c1')
  assert.deepEqual(calls.map(([name]) => name), ['debug.connect', 'debug.disconnect'])
})

test('a change too big to be posted is asked for: once at a time, and once more when it changed meanwhile', async () => {
  const answers: ((state: RunnerState) => void)[] = []
  const store = createStore((() => new Promise((resolve) => answers.push(resolve as never))) as never, () => {})
  const first = store.loadRunner()
  void store.loadRunner()
  void store.loadRunner()
  assert.equal(answers.length, 1)
  answers[0](EMPTY)
  await new Promise((resolve) => setTimeout(resolve))
  assert.equal(answers.length, 2)
  answers[1](RUNNING)
  await first
  assert.equal(answers.length, 2)
  assert.deepEqual(store.get().runner, RUNNING)
})

test("an agent's run shows the Running tab, unless the person uses the panel or a thread is paused", () => {
  const store = createStore(fakeBridge({}).request, () => {})
  store.setTab('all')
  assert.equal(store.showRunning(true), false)
  assert.equal(store.get().tab, 'all')
  store.setQuery('web')
  assert.equal(store.showRunning(false), true)
  // The search stays: only the tab changes.
  assert.deepEqual([store.get().tab, store.get().query], ['running', 'web'])
  assert.equal(store.showRunning(false), false)
  store.setTab('debug')
  store.setDebug({ stops: [{ thread: 't1' }] } as never)
  assert.equal(store.showRunning(false), false)
  assert.equal(store.get().tab, 'debug')
  store.setDebug({ stops: [] } as never)
  assert.equal(store.showRunning(false), true)
})
