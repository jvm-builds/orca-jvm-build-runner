import { assert, test } from 'orca/testing'
import type { DebugState } from '../core/debug'
import { debugView } from './debug-view'

const TOMCAT = { id: 'c1', name: 'Tomcat', port: 8000 }
const STATE: DebugState = {
  worktree: 'master', connections: [TOMCAT, { id: 'c2', name: '<b>', port: 5005 }], session: null, stops: [], current: null, message: null,
  breakpoints: [{ id: 'b1', path: 'src/com/example/OrderService.java', line: 42, type: 'com.example.OrderService', on: true, pause: 'thread' }]
}
const PAUSED: DebugState = {
  ...STATE,
  session: { connection: TOMCAT, state: 'connected', worktree: 'master', java: '21' },
  breakpoints: [{ ...STATE.breakpoints[0], state: 'set' }],
  stops: [{ thread: 't1', threadName: 'http-1', place: 'OrderService.total:42', since: 1, breakpoints: ['b1'] }, { thread: 't2', threadName: 'http-2', place: 'OrderService.total:42', since: 1, breakpoints: ['b1'] }],
  current: {
    thread: 't1', frame: 0,
    frames: [{ type: 'com.example.OrderService', method: 'total', line: 42, path: 'src/com/example/OrderService.java' }, { type: 'org.library.Filter', method: 'run', line: 7, path: null }],
    variables: [{ name: 'order', type: 'com.example.Order', text: 'Order', object: { id: 'o1', tag: 'L' } }, { name: 'html', type: 'java.lang.String', text: '"<script>"' }],
    code: { line: 41, text: ['int price;', 'return price < 1;'] },
    otherCode: false
  }
}
const view = (debug: DebugState, patch = {}) => debugView({ debug, asking: null, connectionAt: null, opened: {}, allFrames: false, ...patch })

test('offers to connect, and everything typed or read is escaped', () => {
  const html = view(STATE)
  assert.equal(html.match(/data-action="debug-connect"/g)?.length, 2)
  assert.match(html, /&lt;b&gt;/)
  assert.equal(/<script>|price < 1/.test(html + view(PAUSED)), false)
  assert.match(view({ ...STATE, connections: [] }), /--debug-jvm/)
})

test('shows what is paused: the line, its variables and the other threads', () => {
  const html = view(PAUSED)
  assert.match(html, /⏸ OrderService\.total:42/)
  assert.match(html, /is-here"><span class="c-debug_number">42</)
  assert.match(html, /Also paused/)
  assert.match(html, /Show 1 more/)
  assert.equal(/Filter\.run/.test(html), false)
  assert.match(view(PAUSED, { allFrames: true }), /Filter\.run:7/)
  assert.equal(/New connection|data-action="debug-connect"/.test(html), false)
})

test('says when the app runs other code than the file', () => {
  assert.equal(/runs other code/.test(view(PAUSED)), false)
  assert.match(view({ ...PAUSED, current: { ...PAUSED.current!, otherCode: true } }), /runs other code than this file in <b>master</)
})

test('shows what an opened variable holds', () => {
  assert.match(view(PAUSED, { opened: { '/0:order': [{ name: 'discount', type: '', text: 'null' }] } }), /is-null">null</)
  assert.match(view(PAUSED, { opened: { '/0:order': [] } }), /empty/)
})

test('says when a breakpoint cannot stop', () => {
  const mark = (patch: object) => view({ ...STATE, breakpoints: [{ ...STATE.breakpoints[0], ...patch }] })
  assert.match(mark({ state: 'no-code' }), /no code on this line/)
  assert.match(mark({ state: 'waiting' }), /class not loaded yet/)
  assert.match(mark({ on: false }), /aria-checked="false"/)
})
