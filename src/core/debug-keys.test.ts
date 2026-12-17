import { assert, test } from 'orca/testing'
import { moveOf } from './debug-keys'

const press = (key: string, extra = {}) => moveOf({ key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...extra })

test('the keys of IntelliJ, and nothing with another modifier', () => {
  assert.deepEqual([press('F8'), press('F7'), press('F8', { shiftKey: true }), press('F9')], ['over', 'into', 'out', 'resume'])
  assert.deepEqual([press('F8', { ctrlKey: true }), press('F7', { shiftKey: true }), press('F5'), press('a')], [null, null, null, null])
})
