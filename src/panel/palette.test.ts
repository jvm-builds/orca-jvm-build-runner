import { assert, test } from 'orca/testing'
import { paletteOf } from './palette'

test('the palette is IDEA only when the setting says so, else Orca', () => {
  assert.equal(paletteOf('idea'), 'idea')
  assert.equal(paletteOf('orca'), 'orca')
  for (const value of [undefined, null, '', 'IDEA', 1]) assert.equal(paletteOf(value), 'orca')
})
