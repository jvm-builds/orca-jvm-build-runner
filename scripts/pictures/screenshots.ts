// Draws the README pictures of the All, Frequent and Running tabs with the plugin's own view code and sample data:
// screenshot.html (dark), screenshot-light.html and screenshot-idea.html (dark, General: Palette set to IDEA).
// Run by make.sh, which bundles it: node screenshots.mjs <repo> <out folder>
import { readFileSync, writeFileSync } from 'node:fs'
import { renderBody, renderTabs } from '../../src/panel/view'
import { ICONS } from '../../src/panel/icons'

const [repo, out] = process.argv.slice(2)
const css = readFileSync(`${repo}/src/panel/panel.css`, 'utf8')

const THEMES: Record<string, string> = {
  dark: '--orca-background:#0a0a0a;--orca-foreground:#fafafa;--orca-card:#141414;--orca-muted:#1f1f1f;--orca-muted-foreground:#a3a3a3;--orca-accent:#262626;--orca-accent-foreground:#fafafa;--orca-border:#ffffff1f;--orca-input:#ffffff29;--orca-ring:#737373;--orca-primary:#e5e5e5;--orca-primary-foreground:#171717;--orca-destructive:#e5484d;',
  light: '--orca-background:#ffffff;--orca-foreground:#0a0a0a;--orca-card:#ffffff;--orca-muted:#f4f4f5;--orca-muted-foreground:#6b6b73;--orca-accent:#ececee;--orca-accent-foreground:#0a0a0a;--orca-border:#e4e4e7;--orca-input:#d9d9de;--orca-ring:#a1a1aa;--orca-primary:#18181b;--orca-primary-foreground:#fafafa;--orca-destructive:#dc2626;'
}

const B = 'gradle:/w/shop'
const M = 'maven:/w/search'
const wt = (path: string) => ({ buildId: path, module: '' })
const t = (name: string, group?: string, modules?: number) => ({ name, command: `gradlew ${name}`, group, modules })
const builds = [
  { id: B, tool: 'gradle', name: 'shop', relPath: '.', wrapperDir: '/w/shop', moduleCount: 2, missing: [], tasks: 'listed', stale: false, error: null, listedAt: 1, auto: 'on', due: false },
  { id: M, tool: 'maven', name: 'search', relPath: 'search', wrapperDir: '/w/search', moduleCount: 0, missing: [], tasks: 'listed', stale: false, error: null, listedAt: 1, auto: 'on', due: false }
]
const deploy = { id: 'deploy0001', name: 'Deploy orders', line: 'build && deploy' }
const projects = [
  { name: 'feature/checkout', path: 'shell:/w', relPath: '.', tool: 'shell', target: wt('shell:/w'), scripts: [
    { name: '@db000001', command: 'docker compose up -d db', saved: { id: 'db000001', name: 'Start the DB', line: 'docker compose up -d db' } },
    { name: '@stop00001', command: 'server-stop.sh', saved: { id: 'stop00001', name: 'Stop the server', line: 'server-stop.sh' } }
  ] },
  { name: 'shop', path: B, relPath: '.', tool: 'gradle', target: wt(B), scripts: [
    { name: '@deploy0001', command: 'gradlew build deploy', saved: deploy },
    t('bootRun', 'application'), t('assemble', 'build', 2), t('build', 'build', 2), t('clean', 'build', 2), t('test', 'verification', 2), t('check', 'verification', 2), t('javadoc', 'documentation', 2)
  ] },
  { name: ':app', path: `${B}|:app`, relPath: 'app', tool: 'gradle', target: { buildId: B, module: 'app' }, scripts: [], taskCount: 21 },
  { name: ':orders', path: `${B}|:orders`, relPath: 'orders', tool: 'gradle', target: { buildId: B, module: 'orders' }, scripts: [], taskCount: 17 },
  { name: 'search', path: M, relPath: 'search', tool: 'maven', target: wt(M), scripts: ['clean', 'compile', 'test', 'package', 'install'].map((name) => ({ name, command: `mvnw ${name}` })) }
]
const scan = { workspace: { id: 'ws1', name: 'feature/checkout', path: '/w' }, notice: null, builds, projects }

const now = Date.now()
const run = (key: string, script: string, projectPath: string, patch: object = {}) => ({
  id: `run${key.length}${script.length}xx`.slice(0, 8).padEnd(8, '0'), tool: 'gradle', target: wt(projectPath), key, projectPath, projectName: 'shop', script,
  terminalId: 't', workspaceId: 'ws1', command: script, startedAt: now - 14_000, ...patch
})
const runs = [
  run(`${B}::bootRun`, 'bootRun', B),
  run(`${B}::build`, 'build', B, { finishedAt: now - 12_000, exitCode: 0, startedAt: now - 54_000 }),
  run(`${B}::test`, 'test', B, { finishedAt: now - 1_000, exitCode: 1, startedAt: now - 32_000, agent: true }),
  run('shell:/w::@stop00001', '@stop00001', 'shell:/w', { tool: 'shell', finishedAt: now - 2_000, exitCode: 0, startedAt: now - 4_000 })
]
const row = (key: string, patch: object) => {
  const [projectPath, script] = key.split('::')
  return { key, projectPath, script, workspaceId: 'ws1', projectName: 'shop', tool: 'gradle', target: wt(B), command: script, place: '', count: 0, pinned: false, ...patch }
}
const SCRIPTS = { id: 'shell:/w', name: 'My scripts', tool: 'shell' }
const SHOP = (id: string) => ({ id, name: 'shop', tool: 'gradle' })
const SEARCH = { id: M, name: 'search', tool: 'maven' }
const runner = {
  runs,
  pins: [`${B}::@deploy0001`, 'shell:/w::@db000001'],
  hooks: [{ key: `${B}::test`, before: 'docker compose up -d db' }],
  sections: [
    { name: 'feature/checkout', path: '/w', hint: 'you are here', current: true, builds: [SCRIPTS, SHOP(B), SEARCH], rows: [
      row(`${B}::bootRun`, { count: 12 }),
      row(`${B}::@deploy0001`, { title: 'Deploy orders', place: 'build → deploy', count: 23, pinned: true }),
      row('shell:/w::@db000001', { tool: 'shell', projectName: 'My scripts', target: wt('shell:/w'), title: 'Start the DB', place: 'docker compose up -d db', count: 9, pinned: true }),
      row('shell:/w::@stop00001', { tool: 'shell', projectName: 'My scripts', target: wt('shell:/w'), title: 'Stop the server', place: 'server-stop.sh', count: 4 }),
      row(`${B}::build`, { count: 17 }),
      row(`${B}::test`, { count: 8 }),
      row(`${M}::install`, { tool: 'maven', projectName: 'search', target: wt(M), count: 11 })
    ] },
    { name: 'main', path: '/m', hint: '', current: false, builds: [SHOP('gradle:/m/shop')], rows: [
      row('gradle:/m/shop::@deploy0001', { title: 'Deploy orders', place: 'build → deploy', count: 23, pinned: true, workspaceId: 'ws2', target: wt('gradle:/m/shop') }),
      row('gradle:/m/shop::bootRun', { count: 12, workspaceId: 'ws2', target: wt('gradle:/m/shop') })
    ] }
  ]
}
const TOMCAT = { id: 'c1', name: 'orders', port: 5005 }
const debug = {
  worktree: 'feature/checkout', connections: [TOMCAT, { id: 'c2', name: 'search', port: 5006 }], muted: false, elsewhere: null, message: null,
  sessions: [{ connection: TOMCAT, state: 'connected', from: null, java: '21' }],
  breakpoints: [
    { id: 'b1', path: 'orders/src/main/java/shop/orders/OrderService.java', line: 42, type: 'shop.orders.OrderService', on: true, pause: 'thread', state: 'set' },
    { id: 'b2', path: 'orders/src/main/java/shop/orders/Cart.java', line: 17, type: 'shop.orders.Cart', on: false, pause: 'thread' }
  ],
  stops: [{ thread: 't1', threadName: 'http-1', app: 'orders', place: 'OrderService.total:42', since: now - 5000, breakpoints: ['b1'] }],
  current: {
    thread: 't1', worktree: 'feature/checkout', frame: 0,
    frames: [{ type: 'shop.orders.OrderService', method: 'total', line: 42, path: 'orders/src/main/java/shop/orders/OrderService.java' }, { type: 'shop.orders.OrderController', method: 'checkout', line: 28, path: 'orders/src/main/java/shop/orders/OrderController.java' }],
    variables: [
      { name: 'order', type: 'shop.orders.Order', text: 'Order(id=1042)', object: { id: 'o1', tag: 'L' } },
      { name: 'price', type: 'int', text: '1299' },
      { name: 'coupon', type: 'java.lang.String', text: 'null' }
    ],
    code: { line: 41, text: ['int price = order.lines().sum();', 'return price - discount(coupon);'] },
    otherCode: false
  }
}
const base = {
  scan, runner, error: null, loading: false, query: '', tab: 'all', collapsed: [], groupsOpen: true, tasksOpen: true, buildsOpen: null, groups: [], sectionsClosed: [],
  editorAt: null, asking: null, hooksAt: null, times: null, timesOpen: false, debug, connectionAt: null, opened: {}, allFrames: false
}
// Open: the build's Tasks node and its groups; modules closed, as they start.
const open = { ...base, groupsOpen: false, groups: ['application', 'build', 'verification'].map((g) => `${B}|#${g}`) }

const panel = (tab: string, state: object) => `
  <div class="frame"><div class="l-shell">
    <header class="c-head"><div class="c-head_info"><span class="c-head_title">Builds</span><span class="c-head_ws">feature/checkout</span></div>
      ${tab === 'all' ? `<button class="c-tool_btn">${ICONS.expandAll}</button><button class="c-tool_btn">${ICONS.collapseAll}</button>` : ''}<button class="c-tool_btn">${ICONS.refresh}</button></header>
    <nav class="c-tabs" role="tablist">${renderTabs({ ...state, tab })}</nav>
    ${tab === 'debug' ? '' : `<label class="c-search"><span class="c-search_icon">${ICONS.search}</span><input class="c-search_input" placeholder="Search tasks…"></label>`}
    <main class="c-list">${renderBody({ ...state, tab })}</main>
  </div></div>`

// Three tabs with their captions, 1440×900 CSS pixels.
const captions: [string, string, object][] = [
  ['all', '<b>All</b>: your scripts, then every build, module and task', open],
  ['frequent', '<b>Frequent</b>: pinned and most used, by worktree', base],
  ['running', '<b>Running</b>: what you and your agents run', base]
]
const PICTURES: [string, string, string][] = [['screenshot', 'dark', 'orca'], ['screenshot-light', 'light', 'orca'], ['screenshot-idea', 'dark', 'idea']]
for (const [name, theme, palette] of PICTURES) {
  const html = `<!doctype html><html class="${theme}" data-palette="${palette}"><head><meta charset="utf-8"><style>
    html{${THEMES[theme]}} ${css}
    body{overflow:hidden;height:900px;margin:0;background:${theme === 'dark' ? '#050505' : '#e6e6ea'};padding:24px 24px 0;display:flex;gap:20px;justify-content:center}
    .col{display:flex;flex-direction:column;align-items:center;gap:14px}
    .frame{width:446px;height:810px;border:1px solid var(--p-border);border-radius:10px;overflow:hidden;background:var(--p-background)}
    .cap{font:15px var(--orca-font-sans, system-ui, sans-serif);color:var(--orca-muted-foreground)} .cap b{color:var(--orca-foreground)}
  </style></head><body>${captions.map(([tab, cap, st]) => `<div class="col">${panel(tab, st)}<div class="cap">${cap}</div></div>`).join('')}</body></html>`
  writeFileSync(`${out}/${name}.html`, html)
}
