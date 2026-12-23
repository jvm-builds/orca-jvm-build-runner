// Draws the debugger picture of the README with the plugin's own views and sample data, as debugger.html: the Debug view,
// with the popup of a name pointed at, next to the Debug tab.
// Run by make.sh, which bundles it and src/code/main.ts (as code.js): node debugger.mjs <repo> <out folder>
import { readFileSync, writeFileSync } from 'node:fs'
import { renderBody, renderTabs } from '../../src/panel/view'
import { ICONS } from '../../src/panel/icons'
import type { DebugState, ShownBreakpoint } from '../../src/core/debug'

const [repo, out] = process.argv.slice(2)
const PATH = 'orders/src/main/java/com/example/shop/OrderService.java'
const TEXT = `package com.example.shop;

import java.math.BigDecimal;
import org.springframework.stereotype.Service;

@Service
public class OrderService {

    private static final BigDecimal LIMIT = new BigDecimal("100");

    private final OrderRepository orders;

    public OrderService(OrderRepository orders) {
        this.orders = orders;
    }

    /** What the customer pays, with the discount of large orders. */
    public BigDecimal total(long id) {
        Order order = orders.find(id);
        if (order == null) throw new OrderNotFound("No order " + id);

        BigDecimal total = order.total();
        if (total.compareTo(LIMIT) > 0) {
            total = total.multiply(order.discount());
        }
        return total;
    }

    // Only orders that did not leave the warehouse
    public void cancel(long id) {
        Order order = orders.find(id);
        if (order.isSent()) throw new IllegalStateException("Already sent");
        orders.delete(order);
    }
}
`
const LINE = 24
const bp = (id: string, path: string, line: number, more: Partial<ShownBreakpoint> = {}): ShownBreakpoint => ({
  id, path, line, type: `com.example.shop.${path.split('/').pop()!.replace('.java', '')}`, on: true, pause: 'thread', state: 'set', ...more
})
const mine = bp('b1', PATH, LINE)
const sent = bp('b4', PATH, 32, { on: false, state: undefined })
const connection = { id: 'c1', name: 'Tomcat', port: 8000 }
const library = Array.from({ length: 41 }, () => ({ type: 'org.library.Filter', method: 'run', line: 1, path: null }))
const debug: DebugState = {
  worktree: 'feature/checkout', connections: [connection], muted: false, elsewhere: null, message: null, listening: [],
  sessions: [{ connection, state: 'connected', from: null, java: '21.0.8' }],
  breakpoints: [mine, sent, bp('b2', 'orders/src/main/java/com/example/shop/StockService.java', 57, { pause: 'all' })],
  stops: [{ thread: 't1', threadName: 'http-nio-8080-exec-3', app: 'Tomcat', place: `OrderService.total:${LINE}`, since: 1, breakpoints: ['b1'] }],
  current: {
    thread: 't1', worktree: 'feature/checkout', frame: 0, otherCode: false,
    frames: [
      { type: 'com.example.shop.OrderService', method: 'total', line: LINE, path: PATH },
      { type: 'com.example.shop.CheckoutService', method: 'pay', line: 48, path: 'x' },
      { type: 'com.example.shop.CheckoutController', method: 'pay', line: 31, path: 'x' },
      ...library
    ],
    variables: [
      { name: 'this', type: 'com.example.shop.OrderService', text: 'OrderService', object: { id: '1', tag: 'L' } },
      { name: 'id', type: 'long', text: '1042' },
      { name: 'order', type: 'com.example.shop.Order', text: 'Order', object: { id: '2', tag: 'L' } },
      { name: 'total', type: 'java.math.BigDecimal', text: '129.90' }
    ],
    code: { line: LINE - 2, text: TEXT.split('\n').slice(LINE - 3, LINE + 2) }
  }
}
const opened = {
  '/2:order': [
    { name: 'customer', type: 'java.lang.String', text: '"Ann"' },
    { name: 'items', type: 'java.util.ArrayList', text: 'ArrayList · 3 items', object: { id: '3', tag: 'L' } },
    { name: 'discount', type: 'java.math.BigDecimal', text: '0.90' },
    { name: 'coupon', type: 'java.lang.String', text: 'null' }
  ]
}
const state: any = {
  scan: { workspace: { id: 'a', name: 'feature/checkout', path: '/x' }, notice: null, builds: [], projects: [] }, runner: { runs: [], pins: [], hooks: [], sections: [] },
  error: null, loading: false, query: '', tab: 'debug', collapsed: [], groups: [], asking: null, connectionAt: null, opened, allFrames: false, debug
}

const THEME: Record<string, string> = {
  background: '#111113', foreground: '#f4f4f5', muted: '#1c1c1f', 'muted-foreground': '#a1a1aa', accent: '#27272a', 'accent-foreground': '#f4f4f5', border: '#2c2c31', input: '#333338',
  ring: '#52525b', primary: '#4ec9b0', 'primary-foreground': '#111113', destructive: '#f14c4c', 'font-sans': '"Segoe UI", system-ui, sans-serif', 'font-mono': 'Consolas, monospace'
}
const vars = `:root { ${Object.entries(THEME).map(([name, value]) => `--orca-${name}: ${value};`).join(' ')} } ::-webkit-scrollbar { display: none; }`
const attr = (html: string): string => html.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
const json = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c')

const input = `<div class="c-debug_add"><input class="c-editor_input is-code" placeholder="UserService:42"></div>`
const panel = `<!doctype html><html><head><meta charset="utf-8"><style>${readFileSync(`${repo}/src/panel/panel.css`, 'utf8')} ${vars}</style></head><body><div class="l-shell">
  <header class="c-head"><div class="c-head_info"><span class="c-head_title">Builds</span><span class="c-head_ws">feature/checkout</span></div><button class="c-tool_btn">${ICONS.refresh}</button></header>
  <nav class="c-tabs">${renderTabs(state)}</nav><main class="c-list">${renderBody(state).replace('<div data-breakpoint></div>', input)}</main></div>
  <script>document.querySelectorAll('[data-since]').forEach((one) => (one.textContent = '4s'))</script></body></html>`

const code = { root: '/shop', path: PATH, breakpoints: [mine, sent], muted: false, thread: 't1', here: LINE, top: true, otherCode: false, connectedFrom: null, reveal: null }
// What the worker answers the Debug view: its state, the name pointed at, and what an object holds.
const answers = {
  hover: { variable: debug.current!.variables[2] },
  children: {
    '2': opened['/2:order'],
    '3': [
      { name: '[0]', type: 'com.example.shop.Item', text: 'Item', object: { id: '4', tag: 'L' } },
      { name: '[1]', type: 'com.example.shop.Item', text: 'Item', object: { id: '5', tag: 'L' } },
      { name: '[2]', type: 'com.example.shop.Item', text: 'Item', object: { id: '6', tag: 'L' } }
    ]
  }
}
const fake = `document.documentElement.className = 'dark'; const answers = ${json(answers)}; window.orca = {
  document: { onDidChange: (told) => setTimeout(() => told({ version: 1, readOnly: false, content: { kind: 'text', text: ${json(TEXT.trimEnd())} } }), 5) },
  host: { call: async () => ({ cssFontFamily: 'Consolas, monospace', fontSize: 14, fontWeight: 'normal', lineHeight: 21 }) }, on: () => {},
  settings: { get: async () => 400, onDidChange: () => {} },
  plugin: { on: () => {}, request: async (method, input) =>
    method === 'code.hover' ? answers.hover : method === 'debug.children' ? { variables: answers.children[input.id] ?? [] } : (${json(code)}) } }`
// The pointer rests on "order" of the paused line, then its items open in the popup, as a click does.
const pointing = `<script>setTimeout(() => {
  const walker = document.createTreeWalker(document.querySelector('[data-line="${LINE}"] .c-line_text'), NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent.indexOf('order')
    if (at < 0) continue
    const range = document.createRange()
    range.setStart(node, at + 2)
    range.setEnd(node, at + 3)
    const box = range.getBoundingClientRect()
    document.getElementById('code').dispatchEvent(new PointerEvent('pointermove', { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, bubbles: true }))
    break
  }
  setTimeout(() => {
    document.querySelector('[data-path="/0:order"]')?.click()
    setTimeout(() => document.querySelector('[data-path="/0:order/1:items"]')?.click(), 100)
  }, 800)
}, 1200)</script>`
const view = readFileSync(`${repo}/src/code/index.html`, 'utf8')
  .replace('<link rel="stylesheet" href="./code.css" />', () => `<style>${readFileSync(`${repo}/src/code/code.css`, 'utf8')} ${vars}</style>`)
  .replace('<script type="module" src="./main.ts"></script>', () => `<script>${fake}</script><script>${readFileSync(`${out}/code.js`, 'utf8').replace(/<\/script/g, '<\\/script')}</script>${pointing}`)

writeFileSync(`${out}/debugger.html`, `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; } body { width: 1440px; height: 860px; padding: 24px; display: flex; gap: 20px; background: #0a0a0c; color: #f4f4f5; font-family: "Segoe UI", system-ui, sans-serif; overflow: hidden; }
  figure:first-child { flex: 1; } figure:last-child { width: 450px; } iframe { display: block; width: 100%; height: 780px; border: 1px solid #2c2c31; border-radius: 10px; background: #111113; }
  figcaption { margin-top: 12px; text-align: center; font-size: 14px; color: #a1a1aa; } b { color: #f4f4f5; }
</style></head><body><figure><iframe srcdoc="${attr(view)}"></iframe><figcaption><b>Debug view</b>: click next to a line to stop there, point at a name to see its value</figcaption></figure>
<figure><iframe srcdoc="${attr(panel)}"></iframe><figcaption><b>Debug</b>: the stopped thread, its variables and its stack</figcaption></figure></body></html>`)
