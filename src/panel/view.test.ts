import { assert, test } from 'orca/testing'
import type { RunEntry, RunnerState, ScanResult, SectionRow } from '../core/types'
import type { PanelState } from './store'
import { filterProjects, renderBody, renderTabs } from './view'

const SCAN: ScanResult = {
  workspace: { id: 'ws-1', name: 'repo', path: '/repo' },
  notice: null,
  builds: [],
  projects: [
    { name: 'repo', path: '/repo', relPath: '.', packageManager: 'pnpm', scripts: [{ name: 'lint', command: 'eslint .' }] },
    { name: 'web', path: '/repo/web', relPath: 'web', packageManager: 'pnpm', scripts: [{ name: 'dev', command: 'vite' }, { name: '<b>', command: 'echo "x"' }] }
  ]
}
const row = (key: string, patch: Partial<SectionRow> = {}): SectionRow => {
  const [projectPath, script] = key.split('::')
  return { key, projectPath, script, workspaceId: 'ws-1', projectName: 'web', packageManager: 'pnpm', command: 'vite', place: 'web', count: 0, pinned: false, ...patch }
}
const runner: RunnerState = {
  runs: [{ id: 'run00001', tool: 'pnpm', key: '/repo/web::dev', projectPath: '/repo/web', projectName: 'web', script: 'dev', terminalId: 't1', workspaceId: 'ws-1', command: 'x', startedAt: 1 }],
  pins: ['/repo::lint'],
  sections: [
    { name: 'fix/login', path: '/repo', hint: 'you are here', current: true, rows: [row('/repo/web::dev', { count: 7 }), row('/repo::lint', { pinned: true, place: '', command: 'eslint .' })] },
    { name: 'master', path: '/master', hint: '', current: false, rows: [row('/master/web::dev', { workspaceId: 'ws-2', count: 7 })] }
  ]
}
const state = (patch: Partial<PanelState> = {}): PanelState => ({
  scan: SCAN, runner, error: null, loading: false, query: '', tab: 'all', collapsed: [], editorAt: null, asking: null, times: null, timesOpen: false, ...patch
})

test('All tab lists every project with run or stop controls', () => {
  const html = renderBody(state())
  assert.match(html, /aria-label="Run lint \(repo\)"/)
  assert.match(html, /aria-label="Stop dev \(web\)"/)
  assert.match(html, /class="c-row is-running"/)
  assert.match(html, /aria-label="Unpin lint \(repo\)"/)
})

test('escapes script names and commands', () => {
  const html = renderBody(state())
  assert.ok(!html.includes('<b>'))
  assert.match(html, /&lt;b&gt;/)
  assert.match(html, /echo &quot;x&quot;/)
})

test('collapsed projects hide their rows unless searching', () => {
  assert.ok(!renderBody(state({ collapsed: ['/repo/web'] })).includes('data-script="dev"'))
  assert.ok(renderBody(state({ collapsed: ['/repo/web'], query: 'dev' })).includes('data-script="dev"'))
})

test('search matches script, command and project', () => {
  assert.deepEqual(filterProjects(SCAN.projects, 'vite').map((p) => p.scripts.map((s) => s.name)), [['dev']])
  assert.deepEqual(filterProjects(SCAN.projects, 'web').map((p) => p.name), ['web'])
  assert.deepEqual(filterProjects(SCAN.projects, 'nope'), [])
})

test('Frequent lists scripts by worktree; its rows run by their button only, which names the worktree', () => {
  const html = renderBody(state({ tab: 'frequent' }))
  assert.match(html, /fix\/login<[\s\S]*you are here<[\s\S]*>master</)
  assert.match(html, /data-action="stop" data-key="\/repo\/web::dev" title="Stop dev in fix\/login"/)
  assert.match(html, /data-action="run-row" data-key="\/master\/web::dev" title="Run dev in master"/)
  assert.match(html, /title="Unpin lint"/)
  assert.match(html, />×7</)
  assert.ok(!/class="c-row[ "][^>]*data-action/.test(html))
})

test('Frequent: how long builds took, with the worktrees on request', () => {
  const minute = 60_000
  const times = {
    today: { you: 18 * minute, claude: 0 }, days: 7, total: { you: 78 * minute, claude: 150 * minute },
    worktrees: [{ name: '<fix>', gone: false, you: 12 * minute, claude: 25 * minute }, { name: 'FIX-1', gone: true, you: 0, claude: 8 * minute }]
  }
  const html = (patch: Partial<PanelState>) => renderBody(state({ tab: 'frequent', times, ...patch }))
  assert.match(html({}), /Builds: you <b>18m<\/b> today · <b>1h 18m<\/b> in 7 days/)
  assert.match(html({}), /title="[^"]*you 1h 18m · Claude 2h 30m/)
  assert.ok(!html({}).includes('FIX-1'))
  assert.match(html({ timesOpen: true }), />&lt;fix&gt;<[\s\S]*you 12m · Claude 25m<[\s\S]*>FIX-1<[\s\S]*>deleted<[\s\S]*>Claude 8m</)
  for (const without of [{ times: null }, { query: 'dev' }, { tab: 'running' as const }]) assert.ok(!html(without).includes('c-times'))
  assert.match(html({ times: { ...times, days: 14 } }), /In 14 days: [\s\S]*<\/b> in 14 days/)
  assert.match(html({ times: { ...times, days: 14, worktrees: [] } }), /Builds: none in 14 days/)
})

test('Frequent: search, and what it says when empty', () => {
  const search = (query: string) => renderBody(state({ tab: 'frequent', query }))
  assert.ok(search('ESLINT').includes('lint') && !search('eslint').includes('>master<'))
  assert.ok(search('master').includes('data-key="/master/web::dev"') && !search('master').includes('/repo/web::dev'))
  assert.match(search('nope'), /No matching scripts/)
  const bare = { ...runner, runs: [], sections: [{ ...runner.sections[0], rows: [] }] }
  assert.match(renderBody(state({ tab: 'frequent', runner: bare })), /Nothing here yet/)
  const elsewhere = { ...bare, sections: [...bare.sections, runner.sections[1]] }
  assert.match(renderBody(state({ tab: 'frequent', runner: elsewhere })), /shows up here[\s\S]*>master</)
})

test('Running lists only runs, under their worktree; tabs count what runs', () => {
  const html = renderBody(state({ tab: 'running' }))
  assert.match(html, /data-since="1"/)
  assert.ok(html.includes('fix/login') && !html.includes('>master<') && !html.includes('lint'))
  assert.match(renderTabs(state()), /c-tabs_count">1</)
  assert.match(renderBody(state({ tab: 'running', runner: { ...runner, runs: [] } })), /No scripts running/)
})

test('without a workspace to scan, what runs elsewhere still shows', () => {
  const scan = { ...SCAN, workspace: null, notice: 'Open a workspace to see its scripts.' }
  assert.match(renderBody(state({ scan, tab: 'running' })), /Open a workspace[\s\S]*Stop dev/)
  assert.ok(!renderBody(state({ scan })).includes('Stop dev'))
})

test('finished runs say how they ended', () => {
  const ended = (exitCode: number, tab: PanelState['tab'] = 'running') => renderBody(state({ tab, runner: { ...runner, runs: [{ ...runner.runs[0], finishedAt: 12_001, exitCode }] } }))
  assert.match(ended(0, 'all'), /is-running is-done[\s\S]*✓ 12s/)
  assert.match(ended(0), /is-done[\s\S]*✓ 12s/)
  assert.match(ended(2), /is-failed[\s\S]*✗ exit 2 · 12s/)
  assert.match(ended(130), /is-stopped[\s\S]*stopped · 12s/)
  // Nothing left to stop: only running scripts have the button.
  for (const exitCode of [0, 2, 130]) assert.ok(!ended(exitCode).includes('data-action="stop"'))
  assert.match(renderBody(state({ tab: 'running' })), /data-action="stop"/)
})

test('shows the worker notice and errors', () => {
  assert.match(renderBody(state({ scan: { ...SCAN, notice: 'Remote (SSH) workspaces are not supported yet.' } })), /not supported/)
  assert.match(renderBody(state({ error: 'boom' })), /c-notice is-danger">boom/)
})

const GRADLE_SCAN: ScanResult = {
  ...SCAN,
  projects: [
    {
      name: 'shop', path: 'gradle:/repo/shop', relPath: 'shop', packageManager: 'gradle',
      scripts: [{ name: 'deployToStaging', command: 'gradlew deployToStaging', group: 'deploy', modules: 2 }],
      gradle: { buildId: '/repo/shop', taskPrefix: '' }
    },
    {
      name: ':app', path: 'gradle:/repo/shop|:app', relPath: 'app', packageManager: 'gradle',
      scripts: [{ name: 'test', command: 'gradlew :app:test', group: 'verification', description: 'Runs the tests.' }],
      gradle: { buildId: '/repo/shop', taskPrefix: ':app:' }
    }
  ],
  builds: [{ id: '/repo/shop', name: 'shop', relPath: 'shop', wrapperDir: '/repo/shop', moduleCount: 1, tasks: 'gradle', stale: false, error: null, listedAt: 1 }]
}

test('Gradle builds: build-wide tasks shown, modules collapsed until opened or searched', () => {
  const html = renderBody(state({ scan: GRADLE_SCAN, runner: { runs: [], pins: [], sections: [] } }))
  assert.match(html, /data-script="deployToStaging"/)
  assert.match(html, /deploy · 2 modules/)
  assert.ok(!html.includes('data-script="test"'))
  const opened = renderBody(state({ scan: GRADLE_SCAN, collapsed: ['gradle:/repo/shop|:app'] }))
  assert.match(opened, /data-script="test"/)
  assert.match(opened, /Runs the tests\./)
  assert.match(renderBody(state({ scan: GRADLE_SCAN, query: 'test' })), /data-script="test"/)
})

test('Gradle builds: status and errors', () => {
  const failed = { ...GRADLE_SCAN, builds: [{ ...GRADLE_SCAN.builds[0], tasks: 'error' as const, error: 'Gradle failed <exit 1>' }] }
  assert.match(renderBody(state({ scan: failed })), /Gradle could not list the tasks[\s\S]*Gradle failed &lt;exit 1&gt;/)
  const fresh = { ...GRADLE_SCAN, builds: [{ ...GRADLE_SCAN.builds[0], tasks: 'files' as const, listedAt: null }] }
  assert.match(renderBody(state({ scan: fresh })), /data-action="gradle-refresh" data-build="\/repo\/shop"[^>]*>List all tasks</)
  const stale = { ...GRADLE_SCAN, builds: [{ ...GRADLE_SCAN.builds[0], stale: true }] }
  assert.match(renderBody(state({ scan: stale })), /tasks may be out of date/)
})

const SAVED = { id: 'reset0001', name: 'Reset <DB>', line: ':app:seedDB && :app:deployToStaging' }
const SAVED_SCAN: ScanResult = {
  ...GRADLE_SCAN,
  builds: [{ ...GRADLE_SCAN.builds[0], moduleCount: 50 }],
  projects: GRADLE_SCAN.projects.map((project, i) => (i > 0 ? project : { ...project, scripts: [{ name: '@reset0001', command: 'gradlew …', saved: SAVED }, ...project.scripts] }))
}
const NOTHING: RunnerState = { runs: [], pins: [], sections: [] }

test('saved commands are on top of their build, even a closed one, with their own buttons', () => {
  const html = renderBody(state({ scan: SAVED_SCAN, runner: NOTHING }))
  assert.match(html, /My commands<[\s\S]*c-row_name">Reset &lt;DB&gt;<[\s\S]*c-row_desc">seedDB → deployToStaging</)
  assert.match(html, /data-action="command-edit" data-id="reset0001"/)
  assert.match(html, /data-action="command-remove" data-id="reset0001"/)
  assert.ok(!html.includes('data-script="deployToStaging"'), 'the build itself is closed')
  assert.ok(renderBody(state({ scan: SAVED_SCAN, runner: NOTHING, query: 'reset' })).includes('Reset &lt;DB&gt;'))
  assert.ok(!renderBody(state({ scan: GRADLE_SCAN, runner: NOTHING })).includes('My commands'))
})

test('a row that waits for a second click says so in words', () => {
  const key = 'gradle:/repo/shop::@reset0001'
  assert.match(renderBody(state({ scan: SAVED_SCAN, runner: NOTHING, asking: key })), /is-asking[\s\S]*class="c-ask_btn" data-action="run"[^>]*>Run\?</)
  assert.match(renderBody(state({ scan: SAVED_SCAN, runner: NOTHING, asking: 'remove:reset0001' })), /class="c-ask_btn" data-action="command-remove"[^>]*>Delete\?</)
  const asked = renderBody(state({ tab: 'frequent', asking: '/master/web::dev' }))
  assert.match(asked, /class="c-ask_btn" data-action="run-row" data-key="\/master\/web::dev"[^>]*>Run\?</)
  assert.equal(asked.split('c-ask_btn').length, 2, 'only in that worktree')
})

test('a command of several steps shows where it is; one typed to run once cannot be pinned', () => {
  const key = 'gradle:/repo/shop::@reset0001'
  const started = { ...runner.runs[0], key, projectPath: 'gradle:/repo/shop', script: '@reset0001', tool: 'gradle' as const, title: SAVED.name, line: SAVED.line, step: 1 }
  const one = row(key, { title: SAVED.name, place: 'seedDB → deployToStaging', packageManager: 'gradle' })
  const listed = (run: RunEntry, shown: SectionRow): RunnerState => ({ runs: [run], pins: [], sections: [{ ...runner.sections[0], rows: [shown] }] })
  const html = renderBody(state({ tab: 'running', runner: listed(started, one) }))
  assert.match(html, /c-row_name">Reset &lt;DB&gt;<[\s\S]*c-row_desc">2\/2 deployToStaging</)
  assert.match(html, /data-action="pin"/)
  const all = renderBody(state({ scan: SAVED_SCAN, runner: listed(started, one) }))
  assert.match(all, /c-row_desc">2\/2 deployToStaging</)
  assert.ok(!all.includes('command-edit'), 'changed and deleted once it ended')
  const once = { ...started, key: `gradle:/repo/shop::${SAVED.line}`, script: SAVED.line, title: undefined }
  assert.ok(!renderBody(state({ tab: 'running', runner: listed(once, row(once.key, { packageManager: 'gradle' })) })).includes('data-action="pin"'))
})

test('Frequent: a saved command can be changed from the worktree you are in, while it does not run', () => {
  const key = 'gradle:/repo/shop::@reset0001'
  const one = row(key, { title: SAVED.name, packageManager: 'gradle' })
  const sections = [{ ...runner.sections[0], rows: [one, row('/repo/web::dev')] }, { ...runner.sections[1], rows: [one] }]
  const edits = (runs: RunnerState['runs']) => renderBody(state({ tab: 'frequent', runner: { runs, pins: [], sections } })).split('data-action="command-edit" data-id="reset0001"').length - 1
  assert.equal(edits([]), 1)
  assert.equal(edits([{ ...runner.runs[0], key }]), 0)
})

test('the editor has its place under the build or module it was opened from', () => {
  const at = (editorAt: string | null) => renderBody(state({ scan: SAVED_SCAN, runner: NOTHING, editorAt })).indexOf('<div data-editor>')
  assert.equal(at(null), -1)
  const html = renderBody(state({ scan: SAVED_SCAN, runner: NOTHING }))
  assert.match(html, /data-action="editor-new" data-project="gradle:\/repo\/shop" data-build="\/repo\/shop"/)
  assert.ok(at('gradle:/repo/shop') > 0)
  assert.equal(at('gradle:/repo/shop|:app'), -1, 'its module is hidden while the build is closed')
  const open = renderBody(state({ scan: GRADLE_SCAN, runner: NOTHING, editorAt: 'gradle:/repo/shop|:app' }))
  assert.match(open, /data-module="app"[\s\S]*<div data-editor>/)
  assert.ok(!renderBody(state()).includes('editor-new'), 'no Gradle, no button')
})
