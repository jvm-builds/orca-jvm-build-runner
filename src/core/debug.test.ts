import { assert, test } from 'orca/testing'
import { cleanConnection, debugArgument, decimalText, listenArgument } from './debug'

test('reads a port as people write it', () => {
  assert.deepEqual(cleanConnection({ name: ' My  app ', port: ' localhost:5005 ' }), { name: 'My app', port: 5005 })
  assert.equal(cleanConnection({ name: '', port: 8000 }).name, 'Port 8000')
  for (const port of ['', 'x', '0', '65536', '1.5', 'server:5005']) assert.throws(() => cleanConnection({ name: 'x', port }), /The port is a number/)
})

test('writes a BigDecimal as Java does', () => {
  assert.deepEqual([decimalText(1250n, 2), decimalText(-5n, 2), decimalText(7n, 0), decimalText(0n, 1)], ['12.50', '-0.05', '7', '0.0'])
})

test('gives the option of java that opens the typed port, on this computer only', () => {
  const start = '-agentlib:jdwp=transport=dt_socket,server=y,'
  assert.equal(debugArgument(' 8000 ', false), `${start}suspend=n,address=localhost:8000`)
  assert.equal(debugArgument('localhost:8000', true), `${start}suspend=y,address=localhost:8000`)
  for (const typed of ['', 'abc', '70000', '5005 -Dx=$(y)']) assert.equal(debugArgument(typed, false), `${start}suspend=n,address=localhost:5005`)
})

test('a JVM of a task in debug connects to the debugger, on this computer, and waits for it', () => {
  assert.equal(listenArgument(51234), '-agentlib:jdwp=transport=dt_socket,server=n,suspend=y,address=localhost:51234')
})
