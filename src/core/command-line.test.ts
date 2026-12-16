import { assert, test } from 'orca/testing'
import { isTask, joinSteps, lineError, progressOf, savedId, savedScript, shellSign, shortLine, stepsOf } from './command-line'
import type { Tool } from './types'

test('splits a line into steps of words; quotes keep a word together', () => {
  assert.deepEqual(stepsOf(':m:seedDB  &&:m:deploy -x test'), [[':m:seedDB'], [':m:deploy', '-x', 'test']])
  assert.deepEqual(stepsOf(`test --tests "a b && c" -Pname='x y'`), [['test', '--tests', 'a b && c', '-Pname=x y']])
  assert.deepEqual(stepsOf('./gradlew :m:a && gradlew.bat :m:b && gradle c'), [[':m:a'], [':m:b'], ['c']], 'a copied line works too')
  assert.deepEqual(stepsOf('./mvnw clean && mvnw.cmd test && mvn -v && mvnd package'), [['clean'], ['test'], ['-v'], ['package']])
})

test('tells the tasks of a line from its options', () => {
  const tasksIn = (line: string, tool: Tool) => stepsOf(line).flatMap((step) => step.filter((_, i) => isTask(step, i, tool)))
  assert.deepEqual(tasksIn(':m:clean -x test --offline :m:war && deploy --tests Foo', 'gradle'), [':m:clean', ':m:war', 'deploy'])
  assert.deepEqual(tasksIn('-pl app -am -P dev clean -T 1C -Dx=y verify -rf :app', 'maven'), ['clean', 'verify'])
})

test('says why a line cannot run', () => {
  assert.equal(lineError(':m:seedDB && :m:deploy'), null)
  assert.match(lineError('  ') ?? '', /at least one task/)
  assert.match(lineError(':m:a &&') ?? '', /both sides/)
  assert.match(lineError(':m:a && && :m:b') ?? '', /both sides/)
  assert.match(lineError(':m:a "b') ?? '', /quote/)
  for (const other of [':m:a ; :m:b', ':m:a; :m:b', ':m:a | :m:b', ':m:a & :m:b']) assert.match(lineError(other) ?? '', /Separate the steps/, other)
})

test('writes a line back so that it reads the same', () => {
  for (const line of [`test --tests "a b"`, `run --args 'say "hi"'`, 'a && b -x c']) {
    assert.deepEqual(stepsOf(joinSteps(stepsOf(line))), stepsOf(line))
  }
})

test('short names for rows, and the step a run is at', () => {
  const line = ':orders:seedDB && :orders:clean :orders:deployToStaging -x test'
  const tool = 'gradle'
  assert.equal(shortLine(line, tool), 'seedDB → clean deployToStaging')
  assert.equal(progressOf({ line, tool }), '1/2 seedDB')
  assert.equal(progressOf({ line, step: 1, tool }), '2/2 clean deployToStaging')
  assert.equal(progressOf({ line: ':m:seedDB', tool }), null)
  assert.equal(progressOf({ tool }), null)
  assert.equal(shortLine('-pl app -am clean install -DskipTests && -pl app flyway:migrate', 'maven'), 'clean install → flyway:migrate')
})

test('a saved command is known by its id, which no task name looks like', () => {
  assert.equal(savedId(savedScript('mb1x2y3z4')), 'mb1x2y3z4')
  for (const script of ['build', '@org/pkg:dev', '@x', ':m:@abcdefgh']) assert.equal(savedId(script), null)
})

test('signs that a shell acts on inside a quoted word', () => {
  for (const shell of ['posix', 'powershell'] as const) {
    assert.equal(shellSign(':app:clean && :app:test --tests "Price*" -Pnote="two words"', shell), null)
    assert.equal(shellSign('build "-Pa=\x03"', shell), '\x03')
  }
  assert.equal(shellSign('build&whoami', 'posix'), null)
  for (const line of ['build "-Pa=1&whoami"', 'build -Pa=%PATH%', 'build -Pa=\u2019;whoami;\u2019']) assert.ok(shellSign(line, 'powershell'), line)
})
