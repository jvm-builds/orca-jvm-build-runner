// Draws the cover of the plugin page with the plugin's own view code and sample data, as cover.html.
// Run by make.sh, which bundles it: node cover.mjs <repo> <out folder>
import { readFileSync, writeFileSync } from 'node:fs'
import { groupTools, renderBody, renderTabs } from '../../src/panel/view'
import { ICONS } from '../../src/panel/icons'
import { groupId, type PanelState, type ViewTab } from '../../src/panel/store'
import { scriptsNode } from '../../src/core/scripts'
import { shortLine } from '../../src/core/command-line'
import type { BuildInfo, RunEntry, RunTool, ScanResult, ScriptInfo, ScriptProject, SectionBuild, SectionRow, WorktreeSection } from '../../src/core/types'

const [repo, out] = process.argv.slice(2)
const NOW = Date.now()

type Saved = { id: string; name: string; line: string }
const reset: Saved = { id: 'reset0001', name: 'Reset DB and run', line: 'flywayClean flywayMigrate && bootRun' }
const deploy: Saved = { id: 'deploy001', name: 'Deploy orders', line: ':orders:build && :orders:deploy' }
const rebuild: Saved = { id: 'rebuild01', name: 'Rebuild and run', line: 'install && spring-boot:run' }
const startDb: Saved = { id: 'startdb01', name: 'Start the DB', line: 'docker compose up -d db' }
const stopServer: Saved = { id: 'stopsrv01', name: 'Stop the server', line: 'server-stop.sh' }

const gradle = (ws: string) => `gradle:${ws}/acme-shop`
const maven = (ws: string) => `maven:${ws}/search`
const G = gradle('/ws')
const M = maven('/ws')

// --- The All tab
const build = (id: string, tool: 'gradle' | 'maven', name: string): BuildInfo => ({
  id, tool, name, relPath: name, wrapperDir: `/ws/${name}`, moduleCount: 2, tasks: 'listed', missing: [], stale: false, auto: tool === 'gradle' ? 'on' : 'off', due: false, error: null, listedAt: 1
})
const node = (id: string, tool: 'gradle' | 'maven', name: string, module: string, scripts: ScriptInfo[], taskCount?: number): ScriptProject => ({
  name, path: module ? `${id}|:${module}` : id, relPath: module || name, tool, target: { buildId: id, module }, scripts, ...(taskCount === undefined ? {} : { taskCount })
})
const gw = (name: string, group: string, place: Partial<ScriptInfo>): ScriptInfo => ({ name, command: `gradlew ${name}`, group, ...place })
const own = (saved: Saved): ScriptInfo => ({ name: `@${saved.id}`, command: saved.line, saved })
const mvn = (name: string, place: Partial<ScriptInfo> = {}): ScriptInfo => ({ name, command: `mvnw ${name}`, ...place })
const both = { modules: 2 }
const app = { modules: 1, module: ':app' }
const HELP = ['buildEnvironment', 'dependencies', 'dependencyInsight', 'help', 'javaToolchains', 'outgoingVariants', 'projects', 'properties', 'tasks']
const scan: ScanResult = {
  workspace: { id: 'ws-1', name: 'feature/checkout', path: '/ws' },
  notice: null,
  builds: [build(G, 'gradle', 'acme-shop'), build(M, 'maven', 'search')],
  projects: [
    node(G, 'gradle', 'acme-shop', '', [
      own(deploy), own(reset),
      gw('assemble', 'build', both), gw('bootRun', 'application', app), gw('build', 'build', both), gw('check', 'verification', both), gw('clean', 'build', both),
      gw('flywayClean', 'database', app), gw('flywayMigrate', 'database', app), gw('test', 'verification', both),
      ...HELP.map((name) => gw(name, 'help', both))
    ]),
    node(G, 'gradle', ':app', 'app', [], 21),
    node(G, 'gradle', ':orders', 'orders', [], 17),
    node(M, 'maven', 'search', '', [
      own(rebuild), ...['clean', 'validate', 'compile', 'test', 'package', 'verify', 'install', 'site', 'deploy'].map((name) => mvn(name)),
      mvn('flyway:migrate', { modules: 1, module: 'search-api' }), mvn('spring-boot:run', { modules: 1, module: 'search-api' })
    ]),
    node(M, 'maven', 'search-api', 'search/api', [], 11),
    node(M, 'maven', 'search-index', 'search/index', [], 9),
    scriptsNode('/ws', [startDb, stopServer])
  ]
}

// --- Runs and sections
type What = { tool: RunTool; buildId: string; module: string; project: string; script: string; saved?: Saved }
const command = (ws: string, saved: Saved, tool: RunTool): What => ({
  tool, buildId: tool === 'gradle' ? gradle(ws) : tool === 'maven' ? maven(ws) : `shell:${ws}`, module: '', project: tool === 'gradle' ? 'acme-shop' : tool === 'maven' ? 'search' : 'My scripts', script: `@${saved.id}`, saved
})
const gradleTask = (ws: string, module: string, script: string): What => ({ tool: 'gradle', buildId: gradle(ws), module, project: `:${module}`, script })
const goal = (ws: string, name: string, script: string): What => ({ tool: 'maven', buildId: maven(ws), module: name.replace('-', '/'), project: name, script })
const pathOf = ({ buildId, module }: What): string => (module ? `${buildId}|:${module}` : buildId)
const keyOf = (what: What): string => `${pathOf(what)}::${what.script}`

const runs: RunEntry[] = []
const run = (what: What, ago: number, more: Partial<RunEntry> = {}): What => {
  runs.push({
    id: `run0000${runs.length}`, tool: what.tool, target: { buildId: what.buildId, module: what.module }, key: keyOf(what), projectPath: pathOf(what), projectName: what.project, script: what.script,
    ...(what.saved ? { title: what.saved.name, line: what.saved.line } : {}), terminalId: 't', workspaceId: 'ws-1', command: 'x', startedAt: NOW - ago * 1000, ...more
  })
  return what
}
const ended = (ago: number, took: number, exitCode: number): Partial<RunEntry> => ({ exitCode, finishedAt: NOW - ago * 1000 + took * 1000 })
const row = (what: What, count = 0, pinned = false): SectionRow => ({
  key: keyOf(what), workspaceId: 'ws-1', projectPath: pathOf(what), projectName: what.project, tool: what.tool, script: what.script, target: { buildId: what.buildId, module: what.module },
  ...(what.saved ? { title: what.saved.name } : {}), command: 'x', place: what.saved ? shortLine(what.saved.line, what.tool) : '', count, pinned
})
const buildsIn = (ws: string): SectionBuild[] => [
  { id: `shell:${ws}`, name: 'My scripts', tool: 'shell' },
  { id: gradle(ws), name: 'acme-shop', tool: 'gradle' },
  { id: maven(ws), name: 'search', tool: 'maven' }
]
const section = (name: string, path: string, rows: SectionRow[]): WorktreeSection => ({ name, path, hint: path === '/ws' ? 'you are here' : '', current: path === '/ws', builds: buildsIn(path), rows })

const BOT = { agent: true as const }
const deploying = run(command('/ws', deploy, 'gradle'), 14, { ...BOT, step: 1 })
const stopped = run(command('/ws', stopServer, 'shell'), 17, { ...BOT, ...ended(17, 2, 0) })
const tested = run(goal('/ws', 'search-index', 'test'), 300, ended(300, 22, 0))
const serving = run(goal('/main', 'search-api', 'spring-boot:run'), 734)
const failed = run(gradleTask('/fix', 'orders', 'test'), 500, { ...BOT, ...ended(500, 31, 1) })

const usual = (ws: string): SectionRow[] => [
  row(command(ws, deploy, 'gradle'), 23, true), row(command(ws, startDb, 'shell'), 9, true), row(command(ws, reset, 'gradle'), 12, true), row(gradleTask(ws, 'app', 'test'), 17), row(goal(ws, 'search-index', 'test'), 11)
]
const only = (rows: SectionRow[], drop: What[]): SectionRow[] => rows.filter((one) => !drop.some((what) => keyOf(what) === one.key))
const sections: WorktreeSection[] = [
  section('feature/checkout', '/ws', [row(deploying, 23, true), ...only(usual('/ws'), [deploying, tested]), row(stopped, 6), row(tested, 11)]),
  section('main', '/main', [row(serving, 8), ...usual('/main')]),
  section('fix/stock-sync', '/fix', [...usual('/fix'), row(failed, 5)])
]

const stateOf = (tab: ViewTab): PanelState => ({
  scan, error: null, loading: false, query: '', tab, collapsed: [], groupsOpen: false, tasksOpen: true, buildsOpen: null,
  groups: [groupId(G, 'application'), groupId(G, 'build')], sectionsClosed: [], editorAt: null, asking: null, debug: null, connectionAt: null, opened: {}, allFrames: false, hooksAt: null, times: null, timesOpen: false,
  runner: { runs, hooks: [], sections, pins: [deploy, reset].map((one) => `${G}::@${one.id}`).concat(`${M}::@${rebuild.id}`, `shell:/ws::@${startDb.id}`) }
})

const css = readFileSync(`${repo}/src/panel/panel.css`, 'utf8')
const THEME = `--orca-background: #111113; --orca-foreground: #f4f4f5; --orca-muted: #1c1c1f; --orca-muted-foreground: #a1a1aa;
  --orca-accent: #27272a; --orca-accent-foreground: #f4f4f5; --orca-border: #2c2c31; --orca-input: #333338; --orca-ring: #52525b;
  --orca-primary: #4ec9b0; --orca-primary-foreground: #111113; --orca-destructive: #f14c4c;
  --orca-font-sans: "Segoe UI", system-ui, sans-serif; --orca-font-mono: Consolas, monospace;`
const attr = (html: string): string => html.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
const panel = (tab: ViewTab, zoom = 1): string => {
  const state = stateOf(tab)
  const tools = groupTools(state)
  return attr(`<!doctype html><html><head><meta charset="utf-8"><style>${css} :root { ${THEME} zoom: ${zoom}; } ::-webkit-scrollbar { display: none; }</style></head><body><div class="l-shell">
  <header class="c-head"><div class="c-head_info"><span class="c-head_title">Builds</span><span class="c-head_ws">feature/checkout</span></div>
    ${tools.hidden ? '' : `<button class="c-tool_btn">${ICONS.expandAll}</button><button class="c-tool_btn">${ICONS.collapseAll}</button>`}<button class="c-tool_btn">${ICONS.refresh}</button></header>
  <nav class="c-tabs">${renderTabs(state)}</nav>
  ${tab === 'running' ? '' : `<label class="c-search"><span class="c-search_icon">${ICONS.search}</span><input class="c-search_input" placeholder="Search tasks…"></label>`}
  <main class="c-list">${renderBody(state)}</main></div></body></html>`)
}

const icon = readFileSync(`${repo}/resources/icon.png`).toString('base64')
const BASE = `* { box-sizing: border-box; margin: 0; } body { background: #0a0a0c; color: #f4f4f5; font-family: "Segoe UI", system-ui, sans-serif; overflow: hidden; position: relative; }
  iframe { display: block; border: 1px solid #2c2c31; background: #111113; }`

const tick = '<svg viewBox="0 0 24 24" fill="none" stroke="#4EC9B0" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>'
const cover = `<!doctype html><html><head><meta charset="utf-8"><style>${BASE}
  body { width: 1600px; height: 1000px; background: radial-gradient(900px 620px at 8% 104%, #4a1f10 0%, transparent 70%), radial-gradient(760px 460px at 100% 0%, #33240b 0%, transparent 70%), #0a0a0c; }
  .pitch { position: absolute; left: 88px; top: 0; width: 620px; height: 1000px; display: flex; flex-direction: column; justify-content: center; }
  .pitch img { width: 116px; height: 116px; margin-bottom: 44px; }
  h1 { font-size: 86px; line-height: 1.02; letter-spacing: -2.5px; font-weight: 700; }
  h2 { margin-top: 24px; font-size: 42px; line-height: 1.2; font-weight: 600; color: #fba23a; letter-spacing: -.5px; }
  p { margin-top: 26px; font-size: 29px; line-height: 1.42; color: #b4b4bd; }
  .chat { position: absolute; left: 776px; top: 64px; width: 736px; padding: 30px 32px 32px; border-radius: 20px; background: #18181b; border: 1px solid #34343a; box-shadow: 0 30px 80px #000a; font-size: 25px; line-height: 1.4; }
  .ask { margin-left: auto; width: fit-content; padding: 13px 22px; border-radius: 18px 18px 5px 18px; background: #fba23a; color: #1a1005; font-weight: 600; font-size: 27px; }
  .who { display: flex; align-items: center; gap: 11px; margin: 22px 0 14px; color: #a1a1aa; font-size: 21px; }
  .who svg { width: 28px; height: 28px; color: #fba23a; }
  .call { display: flex; align-items: center; gap: 13px; padding: 10px 16px; margin-top: 8px; border-radius: 10px; background: #222226; font-size: 23px; }
  .call svg { width: 22px; height: 22px; flex: none; } .call b { font-weight: 600; } .call i { margin-left: auto; font-style: normal; color: #a1a1aa; font-size: 20px; }
  .spin { width: 20px; height: 20px; margin: 1px; flex: none; border-radius: 50%; border: 3px solid #4ec9b04d; border-top-color: #4ec9b0; }
  iframe { position: absolute; left: 776px; top: 430px; width: 736px; height: 506px; border-radius: 20px; box-shadow: 0 30px 80px #000a; }
</style></head><body>
  <div class="pitch"><img src="data:image/png;base64,${icon}" alt="">
    <h1>JVM Build<br>Runner</h1><h2>Gradle and Maven,<br>with agent mode</h2>
    <p>Ask your agent to build, test or deploy.<br>It runs your own tasks, and you follow, restart or stop them in Orca’s sidebar.</p></div>
  <div class="chat"><div class="ask">Stop the server, then deploy orders</div>
    <div class="who">${ICONS.agent}Agent</div>
    <div class="call">${tick}<b>Stop the server</b><i>2s</i></div>
    <div class="call"><span class="spin"></span><b>Deploy orders</b><i>running, step 2 of 2</i></div></div>
  <iframe srcdoc="${panel('running', 1.62)}"></iframe>
</body></html>`

writeFileSync(`${out}/cover.html`, cover)
