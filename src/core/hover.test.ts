import { assert, test } from 'orca/testing'
import { chainAt, localAt, wordAt } from './hover'
import { languageOf } from './languages'

const JAVA = languageOf('X.java')!

/** The chain read when pointing at `word`, the first one in `text` after `after`. */
const chainOf = (text: string, word: string, after = 0): string[] | null => {
  const start = text.indexOf(word, after)
  return chainAt(text, start, start + word.length, JAVA)
}

test('the name around a place of a line', () => {
  assert.deepEqual(wordAt('    total += item.price;', 6), { start: 4, end: 9 })
  assert.deepEqual(wordAt('order.total', 11), { start: 6, end: 11 })
  assert.deepEqual(wordAt('café = 1', 2), { start: 0, end: 4 })
  assert.equal(wordAt('    x = 42;', 9), null)
  assert.equal(wordAt('a + b', 2), null)
})

test('a name after dots reads the whole chain', () => {
  assert.deepEqual(chainOf('return order.total;', 'total'), ['order', 'total'])
  assert.deepEqual(chainOf('return order.customer.name;', 'customer'), ['order', 'customer'])
  assert.deepEqual(chainOf('return order . customer\t.name;', 'name'), ['order', 'customer', 'name'])
  assert.deepEqual(chainOf('this.total = total;', 'total'), ['this', 'total'])
  assert.deepEqual(chainOf('this.total = total;', 'total', 6), ['total'])
  assert.deepEqual(chainOf('return this;', 'this'), ['this'])
  assert.deepEqual(chainOf('int size = items.length;', 'length'), ['items', 'length'])
})

test('nothing that would call a method, index, or is not a value', () => {
  assert.equal(chainOf('return total();', 'total'), null)
  assert.equal(chainOf('return order.total ();', 'total'), null)
  assert.equal(chainOf('return find().total;', 'total'), null)
  assert.equal(chainOf('return items[0].total;', 'total'), null)
  assert.equal(chainOf('return "a".length;', 'length'), null)
  assert.equal(chainOf('return new Order(1);', 'Order'), null)
  assert.equal(chainOf('if (o instanceof Order) {', 'Order'), null)
  assert.equal(chainOf('for (int i = 0; i < 9; i++) {', 'for'), null)
  assert.equal(chainOf('return super.total;', 'total'), null)
  assert.equal(chainOf('Class<?> c = Order.class;', 'class'), null)
})

test('a local is known on the lines where it lives, with a value only where it lives now', () => {
  // Line 10 is code 0-4, line 11 is 5-9, line 12 is 10-14; `total` lives from 5, `i` in a loop of 10-14 only.
  const lines = [{ index: 0n, line: 10 }, { index: 5n, line: 11 }, { index: 10n, line: 12 }, { index: 15n, line: 13 }]
  const slots = [{ name: 'total', from: 5n, length: 20 }, { name: 'i', from: 10n, length: 5 }]
  assert.equal(localAt(slots, lines, 11, 'total', 12n), slots[0])
  // Not declared yet on line 10: no local of that name there, so a field, if any.
  assert.equal(localAt(slots, lines, 10, 'total', 12n), undefined)
  // Its line, but the thread is not there yet.
  assert.equal(localAt(slots, lines, 12, 'i', 3n), null)
  assert.equal(localAt(slots, lines, 12, 'i', 11n), slots[1])
  // A line of another method has no code here.
  assert.equal(localAt(slots, lines, 40, 'total', 12n), undefined)
})

test('two locals of one name in two loops: the one that lives now', () => {
  const lines = [{ index: 0n, line: 1 }, { index: 10n, line: 2 }, { index: 20n, line: 3 }]
  const slots = [{ name: 'i', from: 0n, length: 10 }, { name: 'i', from: 10n, length: 10 }]
  assert.equal(localAt(slots, lines, 2, 'i', 12n), slots[1])
  assert.equal(localAt(slots, lines, 1, 'i', 12n), null)
})
