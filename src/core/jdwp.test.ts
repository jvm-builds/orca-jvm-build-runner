import { assert, test } from 'orca/testing'
import { commandPacket, createPacketReader, readEvents, Reader, typeName, Writer, type IdSizes } from './jdwp'

const SIZES: IdSizes = { field: 8, method: 8, object: 8, type: 8, frame: 8 }
const reply = (id: number, data: number[]): Uint8Array => Uint8Array.from([0, 0, 0, 11 + data.length, 0, 0, 0, id, 0x80, 0, 0, ...data])

test('writes a command as the protocol says', () => {
  const data = new Writer(SIZES).byte(1).int(-2).string('é').id('object', 'ff').done()
  assert.deepEqual([...commandPacket(5, 'resumeThread', data)], [0, 0, 0, 30, 0, 0, 0, 5, 0, 11, 3, 1, 255, 255, 255, 254, 0, 0, 0, 2, 195, 169, 0, 0, 0, 0, 0, 0, 0, 255])
})

test('cuts packets wherever the chunks end', () => {
  const bytes = [...reply(1, [7, 8, 9]), ...reply(2, []), ...reply(3, [1])]
  for (const size of [1, 4, 13, 100]) {
    const read = createPacketReader()
    const packets = []
    for (let at = 0; at < bytes.length; at += size) packets.push(...read(Uint8Array.from(bytes.slice(at, at + size))))
    assert.deepEqual(packets.map(({ id, data }) => [id, [...data]]), [[1, [7, 8, 9]], [2, []], [3, [1]]])
  }
  assert.throws(() => createPacketReader()(new TextEncoder().encode('HTTP/1.1 400 Bad Request')), /not the debug port/)
})

test('reads numbers, text and null as Java has them', () => {
  const data = new Writer(SIZES).byte(74).long(-9_000_000_000n).byte(90).byte(1).byte(115).id('object', '2a').byte(76).id('object', '0').done()
  const from = new Reader(data, SIZES)
  assert.deepEqual([from.value().value, from.value().value, from.value().value, from.value().value], [-9_000_000_000n, true, '000000000000002a', null])
})

test('reads the items of an array, with and without their own type', () => {
  const ints = new Writer(SIZES).byte(73).int(2).int(5).int(-5).done()
  assert.deepEqual(new Reader(ints, SIZES).items().map((one) => one.value), [5, -5])
  const objects = new Writer(SIZES).byte(76).int(2).byte(115).id('object', '1').byte(76).id('object', '0').done()
  assert.deepEqual(new Reader(objects, SIZES).items().map((one) => one.tag), ['s', 'L'])
})

test('reads what happened, and what the JVM paused for it', () => {
  const location = { typeTag: 1, type: '0000000000000003', method: '0000000000000004', index: 12n }
  const data = new Writer(SIZES).byte(1).int(2).byte(1).int(9).id('object', '7').location(location).byte(2).int(8).id('object', '7').location(location).done()
  const thread = '0000000000000007'
  assert.deepEqual(readEvents(new Reader(data, SIZES)), { suspend: 1, events: [{ kind: 'step', thread, location }, { kind: 'breakpoint', thread, location }] })
})

test('names types as Java does', () => {
  assert.deepEqual(['Lcom/example/Shop$Cart;', '[[I', '[Ljava/lang/String;', 'Z'].map(typeName), ['com.example.Shop$Cart', 'int[][]', 'java.lang.String[]', 'boolean'])
})
