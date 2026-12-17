import { assert, test } from 'orca/testing'
import { cleanConnection, decimalText } from './debug'

test('reads a port as people write it', () => {
  assert.deepEqual(cleanConnection({ name: ' My  app ', port: ' localhost:5005 ' }), { name: 'My app', port: 5005 })
  assert.equal(cleanConnection({ name: '', port: 8000 }).name, 'Port 8000')
  for (const port of ['', 'x', '0', '65536', '1.5', 'server:5005']) assert.throws(() => cleanConnection({ name: 'x', port }), /The port is a number/)
})

test('writes a BigDecimal as Java does', () => {
  assert.deepEqual([decimalText(1250n, 2), decimalText(-5n, 2), decimalText(7n, 0), decimalText(0n, 1)], ['12.50', '-0.05', '7', '0.0'])
})
