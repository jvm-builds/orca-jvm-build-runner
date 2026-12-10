import { assert, test } from 'orca/testing'
import { asksFirst, DEFAULT_ASK } from './ask'
import { joinSteps, lineError, progressOf, savedId, savedScript, shortLine, stepsOf, tasksIn } from './command-line'

test('splits a line into steps of words; quotes keep a word together', () => {
  assert.deepEqual(stepsOf(':m:seedDB  &&:m:deploy -x test'), [[':m:seedDB'], [':m:deploy', '-x', 'test']])
  assert.deepEqual(stepsOf(`test --tests "a b && c" -Pname='x y'`), [['test', '--tests', 'a b && c', '-Pname=x y']])
  assert.deepEqual(stepsOf('./gradlew :m:a && gradlew.bat :m:b && gradle c'), [[':m:a'], [':m:b'], ['c']], 'a copied line works too')
})

test('tells the tasks of a line from its options', () => {
  assert.deepEqual(tasksIn(':m:clean -x test --offline :m:war && deploy --tests Foo'), [':m:clean', ':m:war', 'deploy'])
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
  assert.equal(shortLine(line), 'seedDB → clean deployToStaging')
  assert.equal(progressOf({ line }), '1/2 seedDB')
  assert.equal(progressOf({ line, step: 1 }), '2/2 clean deployToStaging')
  assert.equal(progressOf({ line: ':m:seedDB' }), null)
  assert.equal(progressOf({}), null)
})

test('a saved command is known by its id, which no task name looks like', () => {
  assert.equal(savedId(savedScript('mb1x2y3z4')), 'mb1x2y3z4')
  for (const script of ['build', '@org/pkg:dev', '@x', ':m:@abcdefgh']) assert.equal(savedId(script), null)
})

test('asks before the tasks of the setting, by name or path, wherever they are', () => {
  assert.ok(asksFirst(DEFAULT_ASK, tasksIn(':orders:seedDB && :orders:deploy')))
  assert.ok(asksFirst(DEFAULT_ASK, ['seedDBs']))
  assert.ok(asksFirst('drop*, :prod:deploy', [':prod:deploy']))
  assert.ok(!asksFirst('drop*, :prod:deploy', [':test:deploy', 'airdrop']))
  assert.ok(!asksFirst(DEFAULT_ASK, tasksIn(':orders:deploy -x seedDB')), 'left out, it does not run')
  assert.ok(!asksFirst('', ['seedDB']))
})
