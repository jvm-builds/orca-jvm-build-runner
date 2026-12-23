import { assert, test } from 'orca/testing'
import { searchOutput } from '../core/run-report'
import { searchPattern } from './safe-search'

test('a regular expression, whatever the case, and one that is none', () => {
  assert.deepEqual(searchPattern(['> Task :test FAILED', 'ok', 'é ERROR: x'], 'failed|error:'), [true, false, true])
  assert.equal(searchPattern(['a'], '('), 'invalid')
  assert.deepEqual(searchPattern([], 'a'), [])
})

test('one that would take hours is given up, and the agent is told', () => {
  const text = `${'a'.repeat(60)}!`
  const began = Date.now()
  assert.match(searchOutput(text, '(a+)+$', searchPattern), /takes too long: give a simpler regular expression/)
  assert.ok(Date.now() - began < 5000)
})
