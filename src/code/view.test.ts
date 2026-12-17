import { assert, test } from 'orca/testing'
import type { CodeState, ShownBreakpoint } from '../core/debug'
import { LANGUAGES } from '../core/languages'
import { codeHtml, elsewhereHtml, lineMarks, menuOf } from './view'

const one: ShownBreakpoint = { id: 'b', path: 'A.java', line: 3, type: 'A', on: true, pause: 'thread' }
const STATE: CodeState = { root: '/shop', path: 'A.java', breakpoints: [one], muted: false, thread: null, here: null, top: true, otherCode: false, connectedFrom: null, reveal: null }
const classes = (patch: Partial<CodeState>, line = 3) => lineMarks({ ...STATE, ...patch }).get(line)?.classes

test('numbers the lines, and escapes the code', () => {
  const { html, lines } = codeHtml('if (a < b)\n  say("<b>");', LANGUAGES[0]!)
  assert.equal(lines, 2)
  assert.match(html, /data-line="2"/)
  assert.match(html, /a &lt; b/)
  assert.equal(html.includes('<b>'), false)
})

test('marks breakpoints by what they can do, and the paused line', () => {
  assert.deepEqual(classes({}), ['is-on', 'is-idle'])
  assert.deepEqual(classes({ breakpoints: [{ ...one, state: 'waiting' }] }), ['is-on', 'is-waiting'])
  assert.deepEqual(classes({ breakpoints: [{ ...one, on: false }] }), ['is-off'])
  assert.deepEqual(classes({ here: 3 }), ['is-on', 'is-idle', 'is-here'])
  assert.deepEqual(classes({ here: 5, top: false }, 5), ['is-here', 'is-caller'])
  assert.match(lineMarks({ ...STATE, muted: true }).get(3)!.title, /muted/)
})

test('a breakpoint does not look ready while the debugger is connected from another worktree', () => {
  const marks = lineMarks({ ...STATE, connectedFrom: 'main' }).get(3)!
  assert.deepEqual(marks.classes, ['is-on', 'is-waiting'])
  assert.match(marks.title, /connected from main/)
  assert.match(elsewhereHtml('<b>x'), /&lt;b&gt;x/)
})

test('the menu says what a click changes', () => {
  assert.deepEqual(menuOf(one).map(({ label }) => label), ['Turn off', 'Pause the whole app', 'Remove'])
  assert.deepEqual(menuOf({ ...one, on: false, pause: 'all' }).map(({ label }) => label), ['Turn on', 'Pause only the thread', 'Remove'])
})
