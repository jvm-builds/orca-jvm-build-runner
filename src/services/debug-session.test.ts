// What a paused frame shows for a chain of names pointed at, against a JVM that answers each question of the protocol.
import { assert, test } from 'orca/testing'
import { Reader, Writer, type CommandName, type IdSizes } from '../core/jdwp'
import { attach, type Frame } from './debug-session'

const SIZES: IdSizes = { field: 8, method: 8, object: 8, type: 8, frame: 8 }
const id = (short: string): string => short.padStart(16, '0')
const tag = (letter: string): number => letter.charCodeAt(0)

/**
 * `shop.Order`, paused in `total()` at code 7, line 11. Its object has `total` 90, `customer` (named Ann), `items` (an
 * array of 3), and its class a static `MAX` 100. The method has `discount` (5) from code 0, and `later` from code 15.
 */
const answers: Partial<Record<CommandName, (from: Reader, to: Writer) => void>> = {
  version: (_, to) => void to.string('Fake').int(17).int(0).string('21').string('Fake VM'),
  thisObject: (_, to) => void to.byte(tag('L')).id('object', 'c1'),
  variableTable: (_, to) => {
    to.int(1).int(2)
    to.long(0n).string('discount').string('I').int(20).int(1)
    to.long(15n).string('later').string('I').int(5).int(2)
  },
  lineTable: (_, to) => {
    to.long(0n).long(19n).int(4)
    for (const [index, line] of [[0n, 10], [5n, 11], [10n, 12], [15n, 13]] as const) to.long(index).int(line)
  },
  frameValues: (from, to) => {
    from.id('object')
    from.id('frame')
    from.int()
    assert.equal(from.int(), 1, 'only the slot of discount is read')
    to.int(1).byte(tag('I')).int(5)
  },
  objectType: (from, to) => void to.byte(1).id('type', { [id('c1')]: 'a1', [id('c2')]: 'a2', [id('c3')]: 'a3' }[from.id('object')]!),
  typeSignature: (from, to) => void to.string({ [id('a1')]: 'Lshop/Order;', [id('a2')]: 'Lshop/Customer;', [id('a3')]: '[I' }[from.id('type')]!),
  superclass: (_, to) => void to.id('type', '0'),
  fields: (from, to) => {
    const fields = {
      [id('a1')]: [['d1', 'total', 'I', 0], ['d2', 'MAX', 'I', 8], ['d3', 'customer', 'Lshop/Customer;', 0], ['d5', 'items', '[I', 0]],
      [id('a2')]: [['d4', 'name', 'Ljava/lang/String;', 0]]
    }[from.id('type')] ?? []
    to.int(fields.length)
    for (const [field, name, signature, modifiers] of fields) to.id('field', field as string).string(name as string).string(signature as string).int(modifiers as number)
  },
  staticValues: (from, to) => {
    from.id('type')
    from.int()
    assert.equal(from.id('field'), id('d2'))
    to.int(1).byte(tag('I')).int(100)
  },
  fieldValues: (from, to) => {
    const object = from.id('object')
    const asked = from.list(() => from.id('field'))
    to.int(asked.length)
    for (const field of asked) {
      const key = `${object} ${field}`
      if (key === `${id('c1')} ${id('d1')}`) to.byte(tag('I')).int(90)
      else if (key === `${id('c1')} ${id('d3')}`) to.byte(tag('L')).id('object', 'c2')
      else if (key === `${id('c1')} ${id('d5')}`) to.byte(tag('[')).id('object', 'c3')
      else if (key === `${id('c2')} ${id('d4')}`) to.byte(tag('s')).id('object', 'e1')
      else throw new Error(`no field ${key}`)
    }
  },
  stringValue: (_, to) => void to.string('Ann'),
  arrayLength: (_, to) => void to.int(3)
}

const session = () => {
  const asked: CommandName[] = []
  const ask = async <T>(name: CommandName, write: (to: Writer) => Writer, read: (from: Reader) => T): Promise<T> => {
    asked.push(name)
    const answer = answers[name]
    if (!answer) throw new Error(`the fake JVM does not answer ${name}`)
    const to = new Writer(SIZES)
    answer(new Reader(write(new Writer(SIZES)).done(), SIZES), to)
    return read(new Reader(to.done(), SIZES))
  }
  return { asked, jvm: attach(async () => ({ ask, close: () => undefined }), { onStop: () => undefined, onBreakpoint: () => undefined, onClose: () => undefined, log: () => undefined }) }
}

const FRAME: Frame = { id: id('f1'), type: 'shop.Order', method: 'total', line: 11, file: 'Order.java', location: { typeTag: 1, type: id('a1'), method: id('b1'), index: 7n } }

test('a name pointed at reads a local, a field, a static field, or a chain of fields', async () => {
  const { jvm, asked } = session()
  const { read } = await jvm
  const text = async (chain: string[], line = 11) => (await read(id('t1'), FRAME, chain, line))?.text ?? null
  assert.equal(await text(['discount']), '5')
  assert.deepEqual(await read(id('t1'), FRAME, ['total'], 11), { name: 'total', type: 'int', text: '90' })
  assert.equal(await text(['MAX']), '100')
  assert.equal(await text(['this', 'total']), '90')
  assert.deepEqual(await read(id('t1'), FRAME, ['customer', 'name'], 11), { name: 'customer.name', type: 'java.lang.String', text: '"Ann"' })
  assert.equal(await text(['items', 'length']), '3')
  // A field of the paused object shows in any method of the file, as the line is not the method's.
  assert.equal(await text(['total'], 40), '90')
  const self = await read(id('t1'), FRAME, ['this'], 11)
  assert.equal(self?.type, 'shop.Order')
  assert.deepEqual(self?.object, { id: id('c1'), tag: 'L' })
  // Reads only: nothing of the protocol that would run code or change a value.
  assert.ok(asked.every((name) => !/invoke|set|redefine|newInstance/i.test(name) || name === 'setEvent'), asked.join())
})

test('a name with nothing to show there shows nothing', async () => {
  const { read } = await session().jvm
  const none = async (chain: string[], line = 11) => assert.equal(await read(id('t1'), FRAME, chain, line), null, chain.join('.'))
  // It lives on line 13, but the thread is on line 11: it has no value yet.
  await none(['later'], 13)
  // Neither a local of that line nor a field.
  await none(['later'], 11)
  await none(['nothing'])
  await none(['items', 'size'])
  await none(['total', 'cents'])
  await none([])
})
