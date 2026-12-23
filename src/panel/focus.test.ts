import { assert, test } from 'orca/testing'
import { findFocus, focusName } from './focus'

test('the focus comes back to the same button, or to its row when it is gone', () => {
  const row = { action: 'activate', key: 'k1' }
  const run = { action: 'run', project: 'p', script: 'build' }
  const pin = { action: 'pin', key: 'k1', pinned: 'false' }
  const find = (names: object[], shown: Record<string, string>[]) => findFocus(names.map((one) => focusName({ ...one })), shown, focusName)
  const other = { action: 'activate', key: 'k2' }
  assert.equal(find([pin, row], [other, row, run, pin]), pin)
  const pinned = { ...pin, pinned: 'true' }
  assert.equal(find([pin, row], [other, row, run, pinned]), pinned, 'it changed its state')
  assert.equal(find([run, row], [other, row, { action: 'stop', key: 'k1' }]), row, 'the task runs: its button is another one')
  assert.equal(find([run, row], [other]), undefined)
})
