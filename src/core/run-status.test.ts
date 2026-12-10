import { assert, test } from 'orca/testing'
import { finishNotice, formatDuration, outcomeOf, parseExitCode, withExitFile } from './run-status'
import type { RunEntry } from './types'

test('wraps the command so its exit code is saved, in the shell syntax', () => {
  assert.equal(
    withExitFile('cd /r && ./gradlew build', '/cache/runs/a1', 'posix'),
    `( trap 'echo $? >| /cache/runs/a1' EXIT; trap 'exit 130' INT TERM HUP; cd /r && ./gradlew build )`
  )
  assert.equal(
    withExitFile('.\\gradlew.bat build', 'C:/cache/runs/a1', 'powershell'),
    `& { $code = 130; try { $global:LASTEXITCODE = 0; .\\gradlew.bat build; $code = $LASTEXITCODE } catch { $code = 1; throw } ` +
      `finally { [IO.File]::WriteAllText('C:/cache/runs/a1', "$code") } }`
  )
})

test('quotes an exit file path with spaces and quotes', () => {
  // The trap's argument reads: echo $? >| '/home/o'\''brien x/a1'
  assert.ok(withExitFile('true', "/home/o'brien x/a1", 'posix').startsWith(String.raw`( trap 'echo $? >| '\''/home/o'\''\'\'''\''brien x/a1'\''' EXIT;`))
  assert.ok(withExitFile('true', "C:/o'brien/a1", 'powershell').includes(`WriteAllText('C:/o''brien/a1'`))
})

test('reads exit codes, and nothing from a file still being written', () => {
  assert.equal(parseExitCode('0\n'), 0)
  assert.equal(parseExitCode('-1073741510'), -1073741510)
  assert.equal(parseExitCode(''), null)
  assert.equal(parseExitCode('1 2'), null)
})

test('formats durations', () => {
  assert.equal(formatDuration(850), '1s')
  assert.equal(formatDuration(133_000), '2m 13s')
  assert.equal(formatDuration(3_720_000), '1h 2m')
})

const run = (exitCode?: number): RunEntry => ({
  id: 'a1', key: 'k', projectPath: 'p', projectName: 'shop', script: 'deployToStaging', tool: 'gradle', gradle: { buildId: '/b', taskPrefix: '', wrapperDir: null },
  terminalId: 't', workspaceId: 'w', command: 'x', startedAt: 0, ...(exitCode === undefined ? {} : { finishedAt: 133_000, exitCode })
})

test('tells success, failure and stopped apart', () => {
  assert.deepEqual([run(), run(0), run(1), run(130), run(-1073741510)].map(outcomeOf), [null, 'success', 'failure', 'stopped', 'stopped'])
})

test('names the tasks of a Gradle module by their full path', () => {
  const gradle = { buildId: '/shop/ShopServer', taskPrefix: ':orders:', wrapperDir: null }
  assert.deepEqual(finishNotice({ ...run(0), gradle }, 'always'), { title: '✅ :orders:deployToStaging', body: 'Finished in 2m 13s' })
  assert.equal(finishNotice({ ...run(1), gradle, script: 'clean build -x test' }, 'always')?.title, '❌ :orders:clean :orders:build -x test')
  // Build-wide: no module to name, so the build stays in the text.
  assert.deepEqual(finishNotice({ ...run(0), projectName: 'ShopServer', gradle: { ...gradle, taskPrefix: '' } }, 'always'), {
    title: '✅ deployToStaging', body: 'Finished in 2m 13s · ShopServer'
  })
})

test('a command of several steps goes by its name, and says which step failed', () => {
  const reset = { gradle: { buildId: '/b', taskPrefix: '', wrapperDir: null }, projectName: 'ShopServer', script: '@reset0001', title: 'Reset DB and deploy', line: ':orders:seedDB && :orders:deploy' }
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
