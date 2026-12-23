import { assert, test } from 'orca/testing'
import { scriptCommand, terminalLine } from './hooks'
import { searchPattern } from '../services/safe-search'
import { isDone, outputOf, ownOutput, rangeOf, reportOf, searchOutput } from './run-report'
import type { RunEntry } from './types'

const run = (more: Partial<RunEntry> = {}): RunEntry => ({
  id: 'run00001', key: 'k', projectPath: 'p', projectName: ':app', script: 'test', tool: 'gradle', target: { buildId: 'gradle:/b', module: 'app' },
  terminalId: 't', workspaceId: 'w', command: 'x', startedAt: 0, ...more
})
const ended = (exitCode: number, more: Partial<RunEntry> = {}) => run({ exitCode, finishedAt: 48_000, ...more })
const hooks = { before: 'db up', after: 'server start', always: false }

test('says how a run ended, or that it goes on', () => {
  assert.equal(reportOf(ended(0), 0), '":app:test" succeeded in 48s.')
  assert.equal(reportOf(ended(1), 0), '":app:test" failed (exit code 1) after 48s.')
  assert.equal(reportOf(ended(130), 0), '":app:test" was stopped after 48s.')
  assert.equal(reportOf(run(), 45_000), '":app:test" is still running after 45s.')
})

test('says which step of a command failed', () => {
  const line = ':app:seedDB && :app:war'
  assert.equal(reportOf(ended(1, { title: 'Deploy', line, step: 1, target: { buildId: 'gradle:/b', module: '' } }), 0), '"Deploy" failed at step 2 of 2, :app:war (exit code 1) after 48s.')
})

test('a task is done while its after command goes on, as one that starts a server does', () => {
  const now = run({ hooks, hook: 'after', exitCode: 0, afterAt: 30_000 })
  assert.equal(isDone(now), true)
  assert.equal(reportOf(now, 90_000), '":app:test" succeeded in 30s. Its after command is still running: server start')
  assert.equal(reportOf({ ...now, finishedAt: 40_000, afterCode: 2 }, 0), '":app:test" succeeded in 30s. Its after command failed (exit code 2): server start')
  assert.equal(isDone(run({ hooks, hook: 'before' })), false)
})

test('a before command that failed: the task did not start', () => {
  assert.equal(reportOf(ended(1, { hooks, hook: 'before' }), 0), '":app:test" did not start: its before command failed (exit code 1): db up')
})

const RUN = { id: 'run00001', command: 'cd /ws/shop && ./gradlew :app:test' }

test('the typed line can go on after the row that names the files', () => {
  const posix = ["$ ( trap 'echo $? >| /cache/runs/run00001' EXIT; trap 'exit 130' INT TERM HUP; cd /ws/sh", 'op && ./gradlew :app:t', 'est )', '> Task :app:test']
  assert.equal(outputOf(posix, RUN), '> Task :app:test')
  const powershell = ["PS> & { $code = 130; try { ... } finally { [IO.File]::WriteAllText('/cache/runs/run00001', ", '"$code") } }', '> Task :app:test']
  assert.equal(outputOf(powershell, RUN), '> Task :app:test')
  // Output that only looks like its end.
  assert.equal(outputOf(["$ ( trap 'echo $? >| /cache/runs/run00001' EXIT; cd /ws/shop && ./gradlew :app:test )", 'done (ok)'], RUN), 'done (ok)')
})

test('keeps the end of the output, without the line the plugin typed', () => {
  const typed = ["$ ( trap 'echo $? >| /cache/runs/run00001' EXIT; cd /b &&", './gradlew :app:test >| /cache/runs/run00001.step )']
  assert.equal(outputOf([...typed, '', '> Task :app:test', '', '', '', 'BUILD SUCCESSFUL   ', ''], RUN), '> Task :app:test\n\nBUILD SUCCESSFUL')
  // Scrolled out of what was read.
  assert.equal(outputOf(['a', 'b'], RUN), 'a\nb')
  assert.equal(outputOf(Array.from({ length: 200 }, (_, i) => `line ${i}`), RUN).split('\n').length, 60)
  assert.ok(outputOf(['x'.repeat(20_000)], RUN).length < 7000)
})

test('the output of a script starts after the line that was typed', () => {
  const command = scriptCommand('db up && db seed', '/ws/shop', 'posix')
  const typed = terminalLine(command, { exitFile: '/cache/runs/abcdefgh1', stepFile: '/cache/runs/abcdefgh1.step', root: '/ws/shop', shell: 'posix' })
  for (const width of [40, 57, 80, 300]) {
    const rows = typed.match(new RegExp(`.{1,${width}}`, 'g')) ?? []
    assert.equal(outputOf([...rows, 'seeded 3 rows'], { id: 'abcdefgh1', command }), 'seeded 3 rows', String(width))
  }
})

test('with options, the typed line goes, and the values in it with it', () => {
  const command = './gradlew :app:bootRun -I /cache/gradle/run-options.gradle'
  const env = [['DB_URL', 'jdbc:secret'], ['JVM_BUILD_RUNNER_OPTIONS', '{"jvm":["-Xmx1g"],"args":[]}']] as const
  for (const shell of ['posix', 'powershell'] as const) {
    const typed = terminalLine(command, { exitFile: '/cache/runs/abcdefgh1', stepFile: '/cache/runs/abcdefgh1.step', root: '/ws', shell, env })
    for (const width of [40, 57, 80, 300]) {
      const rows = typed.match(new RegExp(`.{1,${width}}`, 'g')) ?? []
      assert.equal(outputOf([...rows, 'Started ShopApplication'], { id: 'abcdefgh1', command }), 'Started ShopApplication', `${shell} ${width}`)
    }
  }
})

test('task_output: what matches a search, with 2 lines around, or a range of lines', () => {
  const text = Array.from({ length: 300 }, (_, i) => (i === 100 ? 'jackson-databind 2.17' : `line ${i}`)).join('\n')
  assert.equal(searchOutput(text, 'Jackson', searchPattern), '1 matching line of 300:\n99: line 98\n100: line 99\n101: jackson-databind 2.17\n102: line 101\n103: line 102')
  // Not a regular expression: words, all on the line.
  assert.match(searchOutput(text, '2.17 jackson-databind', searchPattern), /^1 matching line/)
  assert.equal(searchOutput(text, 'databind [', searchPattern), 'No line matches "databind [" in its 300 lines.')
  assert.match(searchOutput(text, 'line', searchPattern), /…cut at 100 lines/)
  assert.equal(searchOutput(text, 'nothing', searchPattern), 'No line matches "nothing" in its 300 lines.')
  assert.equal(rangeOf(text, 2, 2), 'Lines 2 to 3 of 300:\n2: line 1\n3: line 2')
  assert.match(rangeOf(text, -2), /^Lines 299 to 300 of 300:\n299: line 298\n300: line 299$/)
  assert.equal(rangeOf(text, 1, 500).split('\n').length, 101)
  assert.equal(rangeOf(text, 400), 'It has 300 lines.')
})

const rowsOf = (typed: string, width: number): string[] => typed.match(new RegExp(`.{1,${width}}`, 'g')) ?? []
const FILES = { exitFile: '/cache/runs/abcdefgh1', stepFile: '/cache/runs/abcdefgh1.step', root: '/ws' }

test('no value of the run options is ever in the output, however long they are', () => {
  const command = 'cd /ws/shop && ./mvnw verify "-DargLine=-Dtoken=hush-in-line -Xmx1g"'
  for (const count of [1, 2, 5, 50]) {
    const env = Array.from({ length: count }, (_, i) => [`SECRET_${i}`, `hush${'x'.repeat(45)}(${i})`] as const)
    for (const shell of ['posix', 'powershell'] as const) {
      for (const hooks of [undefined, { before: 'db up', after: 'db down', always: true }]) {
        const typed = terminalLine(command, { ...FILES, shell, env, ...(hooks ? { hooks } : {}) })
        for (const width of [37, 60, 80, 120, 200]) {
          const lines = [...rowsOf(typed, width), 'Started ShopApplication', 'done (ok)']
          assert.equal(ownOutput(lines, { id: 'abcdefgh1', command, secret: true }), 'Started ShopApplication\ndone (ok)', `${count} ${shell} ${width}`)
        }
      }
    }
  }
})

test('the last step of a command with several: the line goes too', () => {
  const command = 'cd /ws && ./gradlew :a:war && ./gradlew :b:check'
  const typed = terminalLine('cd /ws && ./gradlew :a:war && echo 1 >| /cache/runs/abcdefgh1.step && ./gradlew :b:check', { ...FILES, shell: 'posix' })
  for (const width of [40, 80]) assert.equal(ownOutput([...rowsOf(typed, width), 'BUILD SUCCESSFUL'], { id: 'abcdefgh1', command }), 'BUILD SUCCESSFUL', String(width))
})

test('when the end of the typed line is not found, its values are not shown, nor what may be the output', () => {
  const typed = terminalLine('cd /ws && ./mvnw verify -Dexec.args=hush', { ...FILES, shell: 'posix', env: [['TOKEN', 'hush'.repeat(20)]] })
  // The options changed, and the worker restarted: what was typed is no longer known.
  const lines = [...rowsOf(typed, 60), 'BUILD SUCCESSFUL']
  assert.equal(ownOutput(lines, { id: 'abcdefgh1', command: 'cd /ws && ./mvnw verify', secret: true }), null)
  // Only the end of the line is left in what was read.
  const known = { id: 'abcdefgh1', command: 'cd /ws && ./mvnw verify -Dexec.args=hush', secret: true }
  for (let from = 1; from <= rowsOf(typed, 60).length; from++) assert.equal(ownOutput(lines.slice(from), known), 'BUILD SUCCESSFUL', String(from))
  // All of it scrolled out.
  assert.equal(ownOutput(['line 1', 'line 2'], known), 'line 1\nline 2')
})
