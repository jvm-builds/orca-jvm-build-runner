import { assert, test } from 'orca/testing'
import { tokenLines } from './highlight'
import { LANGUAGES } from './languages'

const JAVA = LANGUAGES[0]!
/** Each line as `kind:text`, plain text left out. */
const marked = (text: string): string[] =>
  tokenLines(text, JAVA).map((line) => line.filter((one) => one.kind).map((one) => `${one.kind}:${one.text}`).join(' '))

test('tells comments, texts, numbers, annotations and keywords apart', () => {
  assert.deepEqual(marked('@Override public int total() { return 4_2L + x1; } // "no text"'), [
    'annotation:@Override keyword:public keyword:int keyword:return number:4_2L comment:// "no text"'
  ])
  assert.deepEqual(marked(`"a \\" // b" + 'c' + returned`), [`string:"a \\" // b" string:'c'`])
  assert.deepEqual(marked('public @interface Audit {}'), ['keyword:public keyword:interface'])
})

test('a comment or a text block of several lines colours each of them', () => {
  assert.deepEqual(marked('/* a\n * "b"\n */ int c;'), ['comment:/* a', 'comment: * "b"', 'comment: */ keyword:int'])
  assert.deepEqual(marked('"""\n  say "hi"\n  """;'), ['string:"""', 'string:  say "hi"', 'string:  """'])
  // Not closed: an open quote ends with its line, a comment with the file.
  assert.deepEqual(marked('"a\nint b;'), ['string:"a', 'keyword:int'])
  assert.deepEqual(marked('/* a\nint b;'), ['comment:/* a', 'comment:int b;'])
})

test('gives back the whole text, line by line', () => {
  const text = 'class A {\r\n\r\n\tint b = 0x1F; // c\r\n}\r\n'
  assert.deepEqual(tokenLines(text, JAVA).map((line) => line.map((one) => one.text).join('')), ['class A {', '', '\tint b = 0x1F; // c', '}', ''])
})
