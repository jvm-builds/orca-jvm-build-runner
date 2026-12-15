import { assert, test } from 'orca/testing'
import { formatDuration, noticesOf, outcomeOf, whereOf, type NotifyWhen } from './run-status'
import type { RunEntry } from './types'

test('formats durations', () => {
  assert.equal(formatDuration(850), '1s')
  assert.equal(formatDuration(133_000), '2m 13s')
  assert.equal(formatDuration(3_720_000), '1h 2m')
})

const run = (exitCode?: number): RunEntry => ({
  id: 'a1', key: 'k', projectPath: 'p', projectName: 'shop', script: 'deployToStaging', tool: 'gradle', target: { buildId: 'gradle:/b', module: '' },
  terminalId: 't', workspaceId: 'w', command: 'x', startedAt: 0, ...(exitCode === undefined ? {} : { finishedAt: 133_000, exitCode })
})

/** The notification of a run without hooks, once it is what is given. */
const finishNotice = (now: RunEntry, when: NotifyWhen): { title: string; body: string } | null => {
  const [notice] = noticesOf(run(), now, when)
  return notice ? { title: notice.title, body: notice.body } : null
}

test('tells success, failure and stopped apart', () => {
  assert.deepEqual([run(), run(0), run(1), run(130), run(-1073741510)].map(outcomeOf), [null, 'success', 'failure', 'stopped', 'stopped'])
})

test('names the tasks of a module the way the tool does', () => {
  const target = { buildId: 'gradle:/shop/ShopServer', module: 'orders' }
  assert.deepEqual(finishNotice({ ...run(0), target }, 'always'), { title: '✅ :orders:deployToStaging', body: 'Finished in 2m 13s' })
  // Build-wide: no module to name, so the build stays in the text.
  assert.deepEqual(finishNotice({ ...run(0), projectName: 'ShopServer', target: { ...target, module: '' } }, 'always'), {
    title: '✅ deployToStaging', body: 'Finished in 2m 13s · ShopServer'
  })
  const maven = { ...run(1), tool: 'maven' as const, script: 'flyway:migrate', projectName: 'shop-orders', target: { buildId: 'maven:/shop', module: 'apps/orders' } }
  assert.deepEqual(finishNotice(maven, 'always'), { title: '❌ flyway:migrate @ shop-orders', body: 'Failed (exit code 1) after 2m 13s' })
})

test('a command of several steps goes by its name, and says which step failed', () => {
  const reset = { target: { buildId: 'gradle:/b', module: '' }, projectName: 'ShopServer', script: '@reset0001', title: 'Reset DB and deploy', line: ':orders:seedDB && :orders:deploy' }
  assert.deepEqual(finishNotice({ ...run(1), ...reset }, 'always'), { title: '❌ Reset DB and deploy', body: 'Failed at step 1 of 2, :orders:seedDB (exit code 1) after 2m 13s' })
  assert.deepEqual(finishNotice({ ...run(1), ...reset, step: 1 }, 'always')?.body, 'Failed at step 2 of 2, :orders:deploy (exit code 1) after 2m 13s')
  assert.deepEqual(finishNotice({ ...run(0), ...reset, step: 1 }, 'always'), { title: '✅ Reset DB and deploy', body: 'Finished in 2m 13s' })
  assert.equal(finishNotice({ ...run(1), ...reset, line: ':orders:seedDB' }, 'always')?.body, 'Failed (exit code 1) after 2m 13s')
})

test('notifies per setting, never for a stopped run', () => {
  assert.deepEqual(finishNotice(run(0), 'always'), { title: '✅ deployToStaging', body: 'Finished in 2m 13s · shop' })
  assert.deepEqual(finishNotice(run(1), 'failures'), { title: '❌ deployToStaging', body: 'Failed (exit code 1) after 2m 13s · shop' })
  assert.equal(finishNotice(run(0), 'failures'), null)
  assert.equal(finishNotice(run(1), 'never'), null)
  assert.equal(finishNotice(run(130), 'always'), null)
  assert.equal(finishNotice(run(), 'always'), null)
})

test('with hooks: each command is told when it ends, with its own time', () => {
  const hooks = { before: 'docker compose up -d db', after: 'docker compose down', always: true }
  const began: RunEntry = { ...run(), hooks, hook: 'before' }
  const inTask: RunEntry = { ...run(), hooks, begunAt: 4_000 }
  const inAfter: RunEntry = { ...inTask, hook: 'after', exitCode: 0, afterAt: 124_000 }
  const done: RunEntry = { ...inAfter, finishedAt: 133_000, afterCode: 0 }
  const tell = (was: RunEntry, now: RunEntry, when: NotifyWhen = 'always') => noticesOf(was, now, when).map(({ title, body }) => [title, body])
  const before = ['✅ deployToStaging · before', 'Finished in 4s: docker compose up -d db · shop']
  const task = ['✅ deployToStaging', 'Finished in 2m 0s · shop']
  const after = ['✅ deployToStaging · after', 'Finished in 9s: docker compose down · shop']
  assert.deepEqual(tell(began, inTask), [before])
  assert.deepEqual(tell(inTask, inAfter), [task])
  assert.deepEqual(tell(inAfter, done), [after])
  assert.deepEqual(tell(began, done), [before, task, after], 'together when they were quick')
  assert.deepEqual(tell(done, done), [])
  assert.deepEqual(tell(began, done, 'failures'), [])
  assert.deepEqual(tell(began, { ...done, afterCode: 3 }, 'failures'), [['❌ deployToStaging · after', 'Failed (exit code 3) after 9s: docker compose down · shop']])

  // The before command failed, without and with an after command that follows.
  const failed = ['❌ deployToStaging · before', 'Failed (exit code 2) after 5s, the task did not start: docker compose up -d db · shop']
  assert.deepEqual(tell(began, { ...began, exitCode: 2, finishedAt: 5_000 }), [failed])
  assert.deepEqual(tell(began, { ...began, hook: 'after', skipped: true, exitCode: 2, afterAt: 5_000 }, 'failures'), [failed])

  // What the person stopped stays silent, not what follows it. An after command that did not run is not told.
  assert.deepEqual(tell(inTask, { ...done, exitCode: 130 }), [after])
  assert.deepEqual(tell(inTask, { ...done, exitCode: 130, afterCode: 130 }), [])
  assert.deepEqual(tell(inTask, { ...inTask, exitCode: 1, finishedAt: 64_000 }), [['❌ deployToStaging', 'Failed (exit code 1) after 1m 0s · shop']])
})

test('says where a run with hooks is, or where it stopped', () => {
  const hooks = { before: 'up', after: 'down', always: true }
  assert.equal(whereOf({ ...run(), hooks, hook: 'before' }), 'before · up')
  assert.equal(whereOf({ ...run(), hooks }), null)
  assert.equal(whereOf({ ...run(), hooks, hook: 'after' }), 'after · down')
  assert.equal(whereOf({ ...run(), hooks, hook: 'after', skipped: true }), 'after · down')
  assert.equal(whereOf({ ...run(1), hooks, hook: 'after', skipped: true }), 'before · up')
  assert.equal(whereOf({ ...run(1), hooks, hook: 'after', line: 'a && b', step: 1 }), '2/2 b')
})
