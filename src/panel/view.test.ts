import { assert, test } from 'orca/testing'
import type { RunEntry, RunnerState, ScanResult, SectionRow } from '../core/types'
import type { PanelState } from './store'
import { ICONS } from './icons'
import { groupId, tasksNodeId } from './store'
import { filterProjects, groupTools, renderBody, renderTabs, taskGroups } from './view'
import { sectionNodeId } from './sections-view'

const WEB = 'gradle:/repo|:web'
const SCAN: ScanResult = {
  workspace: { id: 'ws-1', name: 'repo', path: '/repo' },
  notice: null,
  builds: [{ id: 'gradle:/repo', tool: 'gradle', name: 'repo', relPath: '.', wrapperDir: '/repo', moduleCount: 1, missing: [], tasks: 'listed', stale: false, error: null, listedAt: 1, auto: 'on', due: false }],
  projects: [
    { name: 'repo', path: 'gradle:/repo', relPath: '.', tool: 'gradle', target: { buildId: 'gradle:/repo', module: '' }, scripts: [{ name: 'lint', command: 'gradlew lint', group: 'checks' }] },
    {
      name: ':web', path: WEB, relPath: 'web', tool: 'gradle', target: { buildId: 'gradle:/repo', module: 'web' },
      scripts: [{ name: 'dev', command: 'gradlew :web:dev', group: 'serve' }, { name: '<b>', command: 'gradlew "x"' }]
    }
  ]
}
const REPO = { id: 'gradle:/repo', name: 'repo', tool: 'gradle' as const }
const NOTHING: RunnerState = { runs: [], pins: [], hooks: [], sections: [] }
const row = (key: string, patch: Partial<SectionRow> = {}): SectionRow => {
  const [projectPath, script] = key.split('::')
  return { key, projectPath, script, workspaceId: 'ws-1', projectName: ':web', tool: 'gradle', target: { buildId: 'gradle:/repo', module: 'web' }, command: 'gradlew :web:dev', place: '', count: 0, pinned: false, ...patch }
}
const runner: RunnerState = {
  runs: [{
    id: 'run00001', tool: 'gradle', target: { buildId: 'gradle:/repo', module: 'web' }, key: `${WEB}::dev`, projectPath: WEB, projectName: ':web', script: 'dev',
    terminalId: 't1', workspaceId: 'ws-1', command: 'x', startedAt: 1
  }],
  pins: ['gradle:/repo::lint'],
  hooks: [],
  sections: [
    {
      name: 'fix/login', path: '/repo', hint: 'you are here', current: true, builds: [REPO],
      rows: [row(`${WEB}::dev`, { count: 7 }), row('gradle:/repo::lint', { target: { buildId: 'gradle:/repo', module: '' }, pinned: true, command: 'gradlew lint' })]
    },
    { name: 'master', path: '/master', hint: '', current: false, builds: [REPO], rows: [row('gradle:/master|:web::dev', { workspaceId: 'ws-2', count: 7 })] }
  ]
}
/** The All tab, with the module :web open and every task group open. */
const state = (patch: Partial<PanelState> = {}): PanelState => ({
  scan: SCAN, runner, error: null, loading: false, query: '', tab: 'all', collapsed: [WEB], groupsOpen: true, tasksOpen: true, buildsOpen: null, groups: [], sectionsClosed: [], editorAt: null, asking: null, hooksAt: null, times: null, timesOpen: false, debug: null, connectionAt: null, opened: {}, allFrames: false, ...patch
})

test('All tab lists every build with run or stop controls', () => {
  const html = renderBody(state())
  assert.match(html, /aria-label="Run lint \(repo\)"/)
  assert.match(html, /aria-label="Stop dev \(:web\)"/)
  assert.match(html, /class="c-row is-running"/)
  assert.match(html, /aria-label="Unpin lint \(repo\)"/)
  assert.match(renderBody(state({ scan: { ...SCAN, builds: [], projects: [] } })), /No Gradle or Maven build found/)
})

test('escapes task names and commands', () => {
  const html = renderBody(state())
  assert.ok(!html.includes('<b>'))
  assert.match(html, /&lt;b&gt;/)
  assert.match(html, /gradlew &quot;x&quot;/)
})

test('a closed build or module hides its rows unless searching', () => {
  assert.ok(!renderBody(state({ collapsed: ['gradle:/repo'] })).includes('data-script="lint"'))
  assert.ok(!renderBody(state({ collapsed: [] })).includes('data-script="dev"'))
  assert.ok(renderBody(state({ collapsed: [], query: 'dev' })).includes('data-script="dev"'))
  assert.match(renderBody(state({ query: 'nope' })), /No matching tasks/)
})

test('search matches name, command, group and module', () => {
  assert.deepEqual(filterProjects(SCAN.projects, 'serve').map((p) => p.scripts.map((s) => s.name)), [['dev']])
  assert.deepEqual(filterProjects(SCAN.projects, 'gradlew "x').map((p) => p.scripts.map((s) => s.name)), [['<b>']])
  assert.deepEqual(filterProjects(SCAN.projects, 'web').map((p) => p.name), [':web'])
  assert.deepEqual(filterProjects(SCAN.projects, 'nope'), [])
})

test('Frequent lists tasks by worktree; its rows run by their button only, which names the worktree', () => {
  const html = renderBody(state({ tab: 'frequent' }))
  assert.match(html, /fix\/login<[\s\S]*you are here<[\s\S]*>master</)
  assert.match(html, /data-action="stop" data-key="gradle:\/repo\|:web::dev" title="Stop :web:dev in fix\/login"/)
  assert.match(html, /data-action="run-row" data-key="gradle:\/master\|:web::dev" title="Run :web:dev in master"/)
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
  assert.ok(search('LINT').includes('lint') && !search('lint').includes('>master<'))
  assert.ok(search('master').includes('data-key="gradle:/master|:web::dev"') && !search('master').includes('/repo|:web::dev'))
  assert.match(search('nope'), /No matching tasks/)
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
  assert.match(renderBody(state({ tab: 'running', runner: { ...runner, runs: [] } })), /No tasks running/)
})

test('without a workspace to scan, what runs elsewhere still shows', () => {
  const scan = { ...SCAN, workspace: null, notice: 'Open a workspace to see its builds.' }
  assert.match(renderBody(state({ scan, tab: 'running' })), /Open a workspace[\s\S]*Stop :web:dev/)
  assert.ok(!renderBody(state({ scan })).includes('Stop dev'))
})

test('finished runs say how they ended', () => {
  const ended = (exitCode: number, tab: PanelState['tab'] = 'running') => renderBody(state({ tab, runner: { ...runner, runs: [{ ...runner.runs[0], finishedAt: 12_001, exitCode }] } }))
  assert.match(ended(0, 'all'), /is-running is-done[\s\S]*✓ 12s/)
  assert.match(ended(0), /is-done[\s\S]*✓ 12s/)
  assert.match(ended(2), /is-failed[\s\S]*✗ exit 2 · 12s/)
  assert.match(ended(130), /is-stopped[\s\S]*stopped · 12s/)
  // Nothing left to stop: only running tasks have the button.
  for (const exitCode of [0, 2, 130]) assert.ok(!ended(exitCode).includes('data-action="stop"'))
  assert.match(renderBody(state({ tab: 'running' })), /data-action="stop"/)
})

test('a finished run counts its tests, in every tab, and not while it runs', () => {
  const tested = (patch: Partial<RunEntry>, tab: PanelState['tab'] = 'running') => renderBody(state({ tab, runner: { ...runner, runs: [{ ...runner.runs[0], ...patch }] } }))
  const failed = { finishedAt: 12_001, exitCode: 1, tests: { passed: 214, failed: 2, skipped: 3 } }
  for (const tab of ['running', 'all', 'frequent'] as const) {
    assert.match(tested(failed, tab), /c-row_tests" title="Tests: 214 passed, 2 failed, 3 skipped"><span class="c-row_passed">✓ 214<\/span> <span class="c-row_failed">✗ 2<\/span><\/span>/, tab)
  }
  assert.match(tested({ finishedAt: 12_001, exitCode: 0, tests: { passed: 5, failed: 0, skipped: 0 } }), /c-row_passed">✓ 5</)
  assert.ok(!tested({ finishedAt: 12_001, exitCode: 1, tests: { passed: 0, failed: 3, skipped: 0 } }).includes('c-row_passed'))
  assert.ok(!tested({ tests: { passed: 5, failed: 0, skipped: 0 } }).includes('c-row_tests'))
  assert.ok(!tested({ finishedAt: 12_001, exitCode: 0 }).includes('c-row_tests'))
})

test('a run whose terminal the plugin closed: × dismisses it, and there is no terminal to go to', () => {
  for (const tab of ['running', 'all'] as const) {
    const html = renderBody(state({ tab, runner: { ...runner, runs: [{ ...runner.runs[0], finishedAt: 12_001, exitCode: 0, agent: true, closed: true }] } }))
    assert.match(html, /data-action="dismiss"[^>]*title="Dismiss [^"]*: its terminal was closed"/, tab)
    assert.ok(!html.includes('data-action="focus"'), tab)
  }
})

test('a line typed to run once has a star that keeps it, as a saved command', () => {
  const line = ':app:test --tests PriceTest'
  const html = renderBody(state({ tab: 'running', runner: { ...runner, runs: [{ ...runner.runs[0], line, script: line, agent: true }] } }))
  assert.match(html, /data-action="keep"[^>]*title="Keep [^"]*: save it as a command, pinned in the Frequent tab"/)
  assert.ok(!html.includes('data-action="pin"'))
})

test('a failed Gradle or Maven run of the person can be given to an agent to fix', () => {
  const html = (patch: Partial<RunEntry>, tab: PanelState['tab'] = 'running') => renderBody(state({ tab, runner: { ...runner, runs: [{ ...runner.runs[0], finishedAt: 12_001, ...patch }] } }))
  for (const tab of ['running', 'all'] as const) assert.match(html({ exitCode: 1 }, tab), /data-action="fix"[^>]*title="Ask an agent to fix /, tab)
  for (const patch of [{ exitCode: 0 }, { exitCode: 130 }, { exitCode: 1, agent: true as const }, { exitCode: 1, tool: 'shell' as const }, { exitCode: 1, skipped: true }, { exitCode: undefined, finishedAt: undefined }]) {
    assert.ok(!html(patch).includes('data-action="fix"'), JSON.stringify(patch))
  }
})

test('shows the worker notice and errors', () => {
  assert.match(renderBody(state({ scan: { ...SCAN, notice: 'Remote (SSH) workspaces are not supported yet.' } })), /not supported/)
  assert.match(renderBody(state({ error: 'boom' })), /c-notice is-danger">boom/)
})

const GRADLE_SCAN: ScanResult = {
  ...SCAN,
  projects: [
    {
      name: 'shop', path: 'gradle:/repo/shop', relPath: 'shop', tool: 'gradle',
      scripts: [{ name: 'deployToStaging', command: 'gradlew deployToStaging', group: 'deploy', modules: 2 }],
      target: { buildId: 'gradle:/repo/shop', module: '' }
    },
    {
      name: ':app', path: 'gradle:/repo/shop|:app', relPath: 'app', tool: 'gradle',
      scripts: [{ name: 'test', command: 'gradlew :app:test', group: 'verification', description: 'Runs the tests.' }],
      target: { buildId: 'gradle:/repo/shop', module: 'app' }
    }
  ],
  builds: [{ id: 'gradle:/repo/shop', tool: 'gradle', name: 'shop', relPath: 'shop', wrapperDir: '/repo/shop', moduleCount: 1, missing: [], tasks: 'listed', stale: false, error: null, listedAt: 1, auto: 'on', due: false }]
}

test('Gradle builds: build-wide tasks shown, modules collapsed until opened or searched', () => {
  const html = renderBody(state({ scan: GRADLE_SCAN, runner: NOTHING }))
  assert.match(html, /data-script="deployToStaging"/)
  assert.match(html, /c-row_desc">2 modules</, 'one group: the tasks stay flat, without it')
  assert.match(html, /c-group_name">shop<[\s\S]*?c-group_desc">gradle</, 'its folder has the same name')
  const elsewhere = { ...GRADLE_SCAN, builds: [{ ...GRADLE_SCAN.builds[0], relPath: 'tools/shop', wrapperDir: null }] }
  assert.match(renderBody(state({ scan: elsewhere })), /c-group_desc">tools\/shop · no wrapper</)
  assert.ok(!html.includes('data-script="test"'))
  const opened = renderBody(state({ scan: GRADLE_SCAN, collapsed: ['gradle:/repo/shop|:app'] }))
  assert.match(opened, /data-script="test"/)
  assert.match(opened, /Runs the tests\./)
  assert.match(renderBody(state({ scan: GRADLE_SCAN, query: 'test' })), /data-script="test"/)
})

test('a task that only one module has names it', () => {
  const [wide, app] = GRADLE_SCAN.projects
  const scan = { ...GRADLE_SCAN, projects: [{ ...wide, scripts: [{ ...wide.scripts[0], modules: 1, module: ':app' }, { name: 'wrapper', command: 'gradlew wrapper', group: 'build setup', modules: 0 }] }, app] }
  assert.match(renderBody(state({ scan })), /c-row_desc">root project<[\s\S]*c-row_desc">:app</, 'build setup comes before deploy')
})

const shop = (tool: 'gradle' | 'maven', groups: (string | undefined)[]) => ({
  name: 'shop', path: `${tool}:/repo/shop`, relPath: 'shop', tool, target: { buildId: `${tool}:/repo/shop`, module: '' },
  scripts: groups.map((group, i) => ({ name: `task${i}`, command: `gradlew task${i}`, ...(group === undefined ? {} : { group }) }))
})

const groupsOf = (tool: 'gradle' | 'maven', groups: (string | undefined)[]) => {
  const node = shop(tool, groups)
  return taskGroups(node, node.scripts)?.map(([name, tasks]) => [name, tasks.map((task) => task.name)]) ?? null
}

test('Gradle tasks go in their groups, sorted by name, those without one in other', () => {
  assert.deepEqual(groupsOf('gradle', ['verification', 'build setup', undefined, 'build', 'other', 'Build Setup']), [
    ['build', ['task3']], ['build setup', ['task1', 'task5']], ['other', ['task2', 'task4']], ['verification', ['task0']]
  ])
  assert.equal(groupsOf('gradle', ['build', 'build']), null, 'one group: flat')
  assert.equal(groupsOf('gradle', [undefined, '']), null, 'from the build files: flat')
  assert.equal(groupsOf('maven', ['build', 'help']), null, 'Maven stays flat')
})

const GROUPED_SCAN: ScanResult = {
  ...GRADLE_SCAN,
  projects: [
    { ...GRADLE_SCAN.projects[0], scripts: [{ name: 'build', command: 'gradlew build', group: 'build', modules: 2 }, { name: 'check', command: 'gradlew check', group: 'verification', modules: 2 }, { name: 'test', command: 'gradlew test', group: 'verification', modules: 2 }, { name: 'testReport', command: 'gradlew testReport', group: 'reporting', modules: 1, module: ':app' }] },
    { ...GRADLE_SCAN.projects[1], scripts: [{ name: 'jar', command: 'gradlew :app:jar', group: 'build' }, { name: 'test', command: 'gradlew :app:test', group: 'verification' }] }
  ]
}
const APP = 'gradle:/repo/shop|:app'

test('task groups start closed, with their count, under the build and its modules', () => {
  const html = renderBody(state({ scan: GROUPED_SCAN, runner: NOTHING, collapsed: [APP], groupsOpen: false }))
  assert.match(html, new RegExp(`data-action="group" data-group="${groupId('gradle:/repo/shop', 'build')}"[^>]*aria-expanded="false"[\\s\\S]*?c-group_name">build<[\\s\\S]*?c-group_count">1<`))
  assert.match(html, /c-group_name">verification<\/span>\s*<span class="c-group_desc"><\/span>\s*<span class="c-group_count">2</)
  assert.match(html, new RegExp(`data-group="${groupId(APP, 'verification')}"`), 'in an open module too')
  assert.ok(!html.includes('data-script='), 'closed groups show no task')
})

test('an open task group shows its tasks; open all opens every group', () => {
  const one = renderBody(state({ scan: GROUPED_SCAN, runner: NOTHING, collapsed: [APP], groupsOpen: false, groups: [groupId('gradle:/repo/shop', 'verification')] }))
  assert.match(one, /data-script="check"[\s\S]*data-script="test"/)
  assert.ok(!one.includes('data-script="build"') && !one.includes('data-script="jar"'))
  const all = renderBody(state({ scan: GROUPED_SCAN, runner: NOTHING, collapsed: [APP], groupsOpen: true }))
  assert.ok(['build', 'check', 'jar'].every((name) => all.includes(`data-script="${name}"`)))
})

test('a search shows the groups it matches, open, with the number of matches', () => {
  const found = renderBody(state({ scan: GROUPED_SCAN, runner: NOTHING, query: 'test', groupsOpen: false }))
  assert.match(found, /c-group_name">reporting<[\s\S]*?c-group_count">1<[\s\S]*?data-script="testReport"/)
  assert.match(found, /c-group_name">verification<[\s\S]*?c-group_count">1<[\s\S]*?data-script="test"/)
  assert.ok(!found.includes('data-script="check"'))
  assert.ok(!found.includes('c-group_name">build<'), 'a group without a match is left out')
})

const TASKS = tasksNodeId('gradle:/repo/shop')

test('with modules, the build tasks sit in a Tasks node above them, open until closed', () => {
  const html = renderBody(state({ scan: GROUPED_SCAN, runner: NOTHING }))
  assert.match(html, new RegExp(`data-project="${TASKS}" aria-expanded="true"[\\s\\S]*?c-group_name">Tasks<[\\s\\S]*?c-group_count">4<[\\s\\S]*?c-group_name">build<[\\s\\S]*?data-project="${APP}"`), 'its groups, then the modules')
  const closed = renderBody(state({ scan: GROUPED_SCAN, runner: NOTHING, collapsed: [TASKS], groupsOpen: true }))
  assert.match(closed, new RegExp(`data-project="${TASKS}" aria-expanded="false"`))
  assert.ok(!closed.includes('data-script="build"') && !closed.includes('c-group_name">build<'))
  assert.match(renderBody(state({ scan: GROUPED_SCAN, runner: NOTHING, collapsed: [TASKS], query: 'check' })), /data-project="[^"]*\|tasks" aria-expanded="true"[\s\S]*?c-group_count">1<[\s\S]*?data-script="check"/, 'a search opens it')
  assert.ok(!renderBody(state({ scan: GROUPED_SCAN, runner: NOTHING, query: 'jar' })).includes('c-group_name">Tasks<'), 'without a match it is left out')
})

test('a build without modules has no Tasks node, and Maven builds with modules have one', () => {
  const alone = { ...GROUPED_SCAN, builds: [{ ...GROUPED_SCAN.builds[0], moduleCount: 0 }], projects: [GROUPED_SCAN.projects[0]] }
  const html = renderBody(state({ scan: alone, runner: NOTHING }))
  assert.ok(!html.includes('c-group_name">Tasks<'))
  assert.match(html, /c-group_name">build</)
  assert.match(renderBody(state({ scan: MAVEN_SCAN, runner: NOTHING })), /c-group_name">Tasks<[\s\S]*data-script="test"/)
})

test('the buttons that open and close all groups show in the All tab, and wait for the end of a search', () => {
  assert.deepEqual(groupTools({ tab: 'all', query: '' }), { hidden: false, disabled: false, titles: ['Open builds, Tasks and all task groups', 'Close everything'] })
  assert.equal(groupTools({ tab: 'frequent', query: '' }).hidden, true)
  assert.equal(groupTools({ tab: 'running', query: '' }).hidden, true)
  assert.deepEqual(groupTools({ tab: 'all', query: 'te' }), { hidden: false, disabled: true, titles: ['Clear the search first', 'Clear the search first'] })
})

const MAVEN_SCAN: ScanResult = {
  ...SCAN,
  projects: [
    { name: 'shop', path: 'maven:/repo', relPath: '.', tool: 'maven', target: { buildId: 'maven:/repo', module: '' }, scripts: [{ name: 'test', command: 'mvnw test' }, { name: 'flyway:info', command: 'mvnw -pl app flyway:info', modules: 1, module: 'shop-app' }] },
    { name: 'shop-app', path: 'maven:/repo|:app', relPath: 'app', tool: 'maven', target: { buildId: 'maven:/repo', module: 'app' }, scripts: [{ name: 'test', command: 'mvnw -pl app -am test' }] }
  ],
  builds: [{ id: 'maven:/repo', tool: 'maven', name: 'shop', relPath: '.', wrapperDir: '/repo', moduleCount: 1, missing: [], tasks: 'listed', stale: false, error: null, listedAt: null, auto: 'off', due: false }]
}

test('Maven builds: modules by their name, and the plugins that are missing', () => {
  const html = renderBody(state({ scan: MAVEN_SCAN, runner: NOTHING, collapsed: ['maven:/repo|:app'] }))
  assert.match(html, /c-row_name">flyway:info<[\s\S]*c-row_desc">shop-app</)
  assert.match(html, /c-group_name">shop-app</)
  assert.match(html, /mvnw -pl app -am test/)
  assert.ok(!html.includes('tasks-refresh'), 'its goals are read from the files: there is nothing to ask')

  const build = (patch: object) => renderBody(state({ scan: { ...MAVEN_SCAN, builds: [{ ...MAVEN_SCAN.builds[0], ...patch }] }, runner: NOTHING }))
  const missing = ['exec-maven-plugin']
  assert.match(build({ tasks: 'files', missing }), /some goals missing<[\s\S]*The goals of exec-maven-plugin are not listed[\s\S]*has not downloaded it yet[\s\S]*data-action="tasks-refresh" data-build="maven:\/repo"[^>]*>List all goals</)
  assert.match(build({ tasks: 'files', missing: [...missing, '<x>'] }), /title="exec-maven-plugin\n&lt;x&gt;">2 plugins</)
  assert.match(build({ tasks: 'loading', missing }), /Maven is downloading/)
  assert.match(build({ tasks: 'error', missing, error: 'no <net>' }), /title="Have Maven download the missing plugins again"[\s\S]*did not bring every plugin[\s\S]*>Try again<[\s\S]*<pre>no &lt;net&gt;</)
})

test('Gradle builds: status and errors', () => {
  const failed = { ...GRADLE_SCAN, builds: [{ ...GRADLE_SCAN.builds[0], tasks: 'error' as const, error: 'Gradle failed <exit 1>' }] }
  assert.match(renderBody(state({ scan: failed })), /Gradle could not list the tasks[\s\S]*data-action="tasks-refresh" data-build="gradle:\/repo\/shop"[^>]*>Try again<[\s\S]*Gradle failed &lt;exit 1&gt;/)
  const fresh = { ...GRADLE_SCAN, builds: [{ ...GRADLE_SCAN.builds[0], tasks: 'files' as const, listedAt: null }] }
  assert.match(renderBody(state({ scan: fresh })), /data-action="tasks-refresh" data-build="gradle:\/repo\/shop"[^>]*>List all tasks</)
  const stale = { ...GRADLE_SCAN, builds: [{ ...GRADLE_SCAN.builds[0], stale: true }] }
  assert.match(renderBody(state({ scan: stale })), /tasks may be out of date/)
})

test('Gradle builds: what the header says while tasks load by themselves', () => {
  const files = { tasks: 'files' as const, listedAt: null, due: true }
  const page = (build: object, patch: Partial<PanelState> = {}) => renderBody(state({ scan: { ...GRADLE_SCAN, builds: [{ ...GRADLE_SCAN.builds[0], ...build }] }, runner: NOTHING, ...patch }))
  const closed = { collapsed: ['gradle:/repo/shop'] }
  assert.match(page(files, closed), /c-group_desc">loads when opened</)
  assert.match(page({ ...files, due: false, tasks: 'waiting' }), /c-group_desc">waiting to load…<[\s\S]*come from the build files[\s\S]*data-action="tasks-refresh"[^>]*>Load now</)
  const loading = page({ tasks: 'loading', relPath: 'services/shop' }, closed)
  assert.match(loading, /c-spinner[\s\S]*c-group_desc">Loading tasks… · services\/shop</)
  assert.match(page({ tasks: 'loading' }), /this is its last list[\s\S]*data-script="deployToStaging"/, 'its tasks can still be clicked')

  const failed = page({ tasks: 'error', error: null })
  assert.match(failed, /the last time[\s\S]*>Try again<[\s\S]*data-action="tasks-automatic" data-build="gradle:\/repo\/shop" data-on="false"[^>]*>Stop loading this build automatically</)
  assert.ok(!failed.includes('<pre>'))
  assert.match(page({ auto: 'manual' }), /only load when you ask[\s\S]*data-on="true"[^>]*>Load automatically</)
  assert.ok(!page({ ...files, auto: 'off', due: false }).includes('tasks-automatic'))
})

test('a search says which builds are not loaded yet, also without results', () => {
  const files = { ...GRADLE_SCAN.builds[0], tasks: 'files' as const, listedAt: null, due: true }
  const page = (query: string, ...builds: ScanResult['builds']) => renderBody(state({ scan: { ...GRADLE_SCAN, builds }, runner: NOTHING, query }))
  assert.match(page('deploy', files), /^<div class="c-build_status is-note">1 build is not loaded yet[\s\S]*data-action="tasks-load"[^>]*>Load it<[\s\S]*c-build/)
  assert.match(page('nothing has this', files, { ...files, id: 'gradle:/repo/b' }), /2 builds are not loaded yet[\s\S]*>Load them<[\s\S]*No matching tasks/)
  assert.match(page('deploy', { ...files, tasks: 'loading', due: false }), /Loading the tasks of 1 build: more may match/)
  assert.ok(!page('', files).includes('is-note'))
  assert.ok(!page('deploy', GRADLE_SCAN.builds[0]).includes('is-note'))
})

const SAVED = { id: 'reset0001', name: 'Reset <DB>', line: ':app:seedDB && :app:deployToStaging' }
const SAVED_SCAN: ScanResult = {
  ...GRADLE_SCAN,
  builds: [{ ...GRADLE_SCAN.builds[0], moduleCount: 50 }],
  projects: GRADLE_SCAN.projects.map((project, i) => (i > 0 ? project : { ...project, scripts: [{ name: '@reset0001', command: 'gradlew …', saved: SAVED }, ...project.scripts] }))
}
const BUILD = { buildId: 'gradle:/repo/shop', module: '' }

test('saved commands are on top of their build, even a closed one, with their own buttons', () => {
  const html = renderBody(state({ scan: SAVED_SCAN, runner: NOTHING }))
  assert.match(html, /My commands<[\s\S]*c-row_name">Reset &lt;DB&gt;<[\s\S]*c-row_desc">seedDB → deployToStaging</)
  assert.match(html, /data-action="command-edit" data-id="reset0001"/)
  assert.match(html, /data-action="command-remove" data-id="reset0001"/)
  assert.ok(!html.includes('data-script="deployToStaging"'), 'the build itself is closed')
  assert.ok(renderBody(state({ scan: SAVED_SCAN, runner: NOTHING, query: 'reset' })).includes('Reset &lt;DB&gt;'))
  assert.ok(!renderBody(state({ scan: GRADLE_SCAN, runner: NOTHING })).includes('My commands'))
})

test('a row shows what it is until it runs, then how its run goes; task groups are folders', () => {
  const icon = (html: string, name: string): string => html.match(new RegExp(`c-row_icon">(<svg(?:(?!</svg>)[\\s\\S])*</svg>)</span>\\s*<span class="c-row_name">${name}<`))?.[1] ?? ''
  const html = renderBody(state())
  assert.equal(icon(html, 'lint'), ICONS.task)
  assert.equal(icon(html, 'dev'), ICONS.pause)
  assert.match(html, /c-group_icon is-folder">[\s\S]*?<\/span>\s*<span class="c-group_name">serve</)
  assert.equal(icon(renderBody(state({ scan: SAVED_SCAN, runner: NOTHING })), 'Reset &lt;DB&gt;'), ICONS.terminal)
  const ended = (exitCode: number): string => icon(renderBody(state({ runner: { ...runner, runs: [{ ...runner.runs[0], finishedAt: 12_001, exitCode }] } })), 'dev')
  assert.equal(ended(0), ICONS.check)
  assert.equal(ended(1), ICONS.cross)
})

test('deleting a saved command waits for a second click and says so in words', () => {
  assert.match(renderBody(state({ scan: SAVED_SCAN, runner: NOTHING, asking: 'reset0001' })), /is-asking[\s\S]*class="c-ask_btn" data-action="command-remove"[^>]*>Delete\?</)
})

test('a command of several steps shows where it is; one typed to run once cannot be pinned', () => {
  const key = 'gradle:/repo/shop::@reset0001'
  const started = { ...runner.runs[0], key, projectPath: 'gradle:/repo/shop', script: '@reset0001', target: BUILD, title: SAVED.name, line: SAVED.line, step: 1 }
  const one = row(key, { title: SAVED.name, place: 'seedDB → deployToStaging', target: BUILD })
  const listed = (run: RunEntry, shown: SectionRow): RunnerState => ({ runs: [run], pins: [], hooks: [], sections: [{ ...runner.sections[0], rows: [shown] }] })
  const html = renderBody(state({ tab: 'running', runner: listed(started, one) }))
  assert.match(html, /c-row_name">Reset &lt;DB&gt;<[\s\S]*c-row_desc">2\/2 deployToStaging</)
  assert.match(html, /data-action="pin"/)
  const all = renderBody(state({ scan: SAVED_SCAN, runner: listed(started, one) }))
  assert.match(all, /c-row_desc">2\/2 deployToStaging</)
  assert.ok(!all.includes('command-edit'), 'changed and deleted once it ended')
  const once = { ...started, key: `gradle:/repo/shop::${SAVED.line}`, script: SAVED.line, title: undefined }
  assert.ok(!renderBody(state({ tab: 'running', runner: listed(once, row(once.key, { target: BUILD })) })).includes('data-action="pin"'))
})

test('Frequent: a saved command can be changed from the worktree you are in, while it does not run', () => {
  const key = 'gradle:/repo/shop::@reset0001'
  const one = row(key, { title: SAVED.name, target: BUILD })
  const sections = [{ ...runner.sections[0], rows: [one, row(`${WEB}::dev`)] }, { ...runner.sections[1], rows: [one] }]
  const edits = (runs: RunnerState['runs']) => renderBody(state({ tab: 'frequent', runner: { runs, pins: [], hooks: [], sections } })).split('data-action="command-edit" data-id="reset0001"').length - 1
  assert.equal(edits([]), 1)
  assert.equal(edits([{ ...runner.runs[0], key }]), 0)
})

test('the editor has its place under the build or module it was opened from', () => {
  const at = (editorAt: string | null) => renderBody(state({ scan: SAVED_SCAN, runner: NOTHING, editorAt })).indexOf('<div data-editor>')
  assert.equal(at(null), -1)
  const html = renderBody(state({ scan: SAVED_SCAN, runner: NOTHING }))
  assert.match(html, /data-action="editor-new" data-project="gradle:\/repo\/shop" title="Save a command for shop/)
  assert.ok(at('gradle:/repo/shop') > 0)
  assert.equal(at('gradle:/repo/shop|:app'), -1, 'its module is hidden while the build is closed')
  const open = renderBody(state({ scan: GRADLE_SCAN, runner: NOTHING, editorAt: 'gradle:/repo/shop|:app' }))
  assert.match(open, /data-action="editor-new" data-project="gradle:\/repo\/shop\|:app"[\s\S]*<div data-editor>/)
})

test('a task with hooks: a mark, the full command in its tooltip, and the editor under it', () => {
  const key = `${WEB}::dev`
  const hooks = { before: 'docker compose up -d db', after: 'docker compose down', always: true }
  const html = renderBody(state({ runner: { ...runner, runs: [], hooks: [{ key, ...hooks }] }, hooksAt: key }))
  assert.match(html, /c-row_name">dev<\/span><span class="c-row_hooks" title="Before: docker compose up -d db\nAfter, also/)
  assert.ok(html.includes('Before: docker compose up -d db\ngradlew :web:dev\nAfter, also when it fails or is stopped: docker compose down'))
  assert.match(html, /data-action="hooks-edit" data-key="gradle:\/repo\|:web::dev" title="Run options of dev \(:web\)…" aria-label="[^"]*">/)
  assert.match(html, /class="c-row_btn is-set" data-action="hooks-edit"/)
  assert.equal(html.split('<div data-hooks></div>').length, 2)
  // No marks elsewhere; while a task runs, its hooks cannot be changed.
  assert.equal(html.split('c-row_hooks').length, 2)
  assert.ok(!renderBody(state()).includes('data-action="hooks-edit" data-key="gradle:/repo|:web::dev"'))
})

test('the options of a task show in its tooltip, values included, and light its button', () => {
  const key = `${WEB}::dev`
  const hooks = { before: '', after: '', always: false, env: [{ name: 'DB_URL', value: 'jdbc:h2:mem' }], profiles: 'dev,local', jvm: '-Xmx1g', args: '--port=1' }
  const html = renderBody(state({ runner: { ...runner, runs: [], hooks: [{ key, ...hooks }] } }))
  assert.ok(html.includes('gradlew :web:dev\nEnvironment: DB_URL=jdbc:h2:mem\nSpring profiles: dev,local\nJVM options: -Xmx1g\nProgram arguments: --port=1'))
  assert.match(html, /aria-label="Has run options"/)
  assert.match(html, /class="c-row_btn is-set" data-action="hooks-edit"/)
})

test('a run in its before or after command says so; a failed after command shows at the end of its row', () => {
  const run = { ...runner.runs[0], hooks: { before: 'up', after: 'down', always: true } }
  assert.match(renderBody(state({ runner: { ...runner, runs: [{ ...run, hook: 'before' }] } })), /c-row_desc">before · up</)
  assert.match(renderBody(state({ tab: 'running', runner: { ...runner, runs: [{ ...run, hook: 'after' }] } })), /c-row_desc">after · down</)
  const ended = { ...run, hook: 'after' as const, finishedAt: 2001, exitCode: 0, afterCode: 3 }
  assert.match(renderBody(state({ runner: { ...runner, runs: [ended] } })), /c-row_meta">✓ 2s · after ✗ exit 3</)
})

test('a run that an agent started is marked in every tab', () => {
  const byAgent: RunnerState = { ...runner, runs: runner.runs.map((run) => ({ ...run, agent: true })) }
  for (const tab of ['all', 'frequent', 'running'] as const) {
    assert.match(renderBody(state({ tab, runner: byAgent })), /aria-label="Started by an agent"/, tab)
    assert.ok(!renderBody(state({ tab })).includes('Started by an agent'), tab)
  }
})

test('Gradle and Maven rows have a bug that starts them in debug; a run in debug shows its port, and ⟳ says it stays so', () => {
  const html = renderBody(state())
  assert.match(html, /class="c-row_btn is-debug" data-action="debug-run"[^>]*aria-label="Debug lint \(repo\)"/, 'green as ▶')
  assert.ok(!html.includes('Debug dev (:web)'), 'not while it runs')
  const inDebug: RunnerState = { ...runner, runs: runner.runs.map((run) => ({ ...run, debug: 51234 })) }
  for (const tab of ['all', 'frequent', 'running'] as const) {
    const shown = renderBody(state({ tab, runner: inDebug }))
    assert.match(shown, /title="Started in debug: its JVMs connect to the debugger on port 51234"/, tab)
    assert.match(shown, /aria-label="Restart (dev \(:web\)|:web:dev in fix\/login) in debug"/, tab)
    assert.ok(!renderBody(state({ tab })).includes('Started in debug'), tab)
  }
  // Once it ended, the bug starts it again in debug, and the mark is gone.
  const ended: RunnerState = { ...inDebug, runs: inDebug.runs.map((run) => ({ ...run, finishedAt: 2, exitCode: 0 })) }
  const done = renderBody(state({ runner: ended }))
  assert.match(done, /aria-label="Debug dev \(:web\)"/)
  assert.match(done, /Run dev \(:web\) again in debug/)
  assert.ok(!done.includes('Started in debug'))
  assert.match(renderBody(state({ tab: 'frequent' })), /aria-label="Debug lint in fix\/login"/)
})

test('scripts stand above the builds, with run options of their own', () => {
  const id = 'shell:/repo'
  const saved = { id: 'abcdefgh1', name: 'Start <DB>', line: 'db up && db seed' }
  const node = { name: 'My scripts', path: id, relPath: '.', tool: 'shell' as const, target: { buildId: id, module: '' }, scripts: [] }
  const withNode = (scripts: ScanResult['projects'][0]['scripts'], patch: Partial<PanelState> = {}) => renderBody(state({ scan: { ...SCAN, projects: [...SCAN.projects, { ...node, scripts }] }, ...patch }))
  assert.match(withNode([]), /My scripts.*New script.*class="c-group_name">repo/s)
  const html = withNode([{ name: '@abcdefgh1', command: saved.line, saved }])
  assert.match(html, /Run Start &lt;DB&gt; \(My scripts\)/)
  assert.match(html, /c-row_desc">db up &amp;&amp; db seed</)
  assert.ok(html.includes('title="Run options of Start &lt;DB&gt; (My scripts)…"'))
  assert.ok(!html.includes('Debug Start'), 'a script cannot start in debug')
  // A search only shows those it matches.
  assert.ok(!withNode([{ name: '@abcdefgh1', command: saved.line, saved }], { query: 'lint' }).includes('My scripts'))
  assert.ok(withNode([{ name: '@abcdefgh1', command: saved.line, saved }], { query: 'seed' }).includes('My scripts'))
  assert.ok(!withNode([{ name: '@abcdefgh1', command: saved.line, saved }], { collapsed: [id] }).includes('db seed'))
})

test('Frequent and Running: the scripts, then each build that holds a row, with its rows in one list', () => {
  const search = { id: 'maven:/repo/search', name: 'search', tool: 'maven' as const }
  const scripts = { id: 'shell:/repo', name: 'My scripts', tool: 'shell' as const }
  const rows = [
    row('maven:/repo/search::install', { command: 'mvnw install', tool: 'maven', projectName: 'search', target: { buildId: search.id, module: '' } }),
    row(`${WEB}::dev`),
    row('gradle:/repo::lint', { command: 'gradlew lint', projectName: 'repo', target: { buildId: 'gradle:/repo', module: '' } }),
    row('gradle:/repo::@reset0001', { command: 'gradlew :app:seedDB', projectName: 'repo', title: 'Reset', place: 'seedDB → deploy', target: { buildId: 'gradle:/repo', module: '' } }),
    row('shell:/repo::@db000001', { command: 'db up', tool: 'shell', projectName: 'My scripts', title: 'Start the DB', place: 'db up', target: { buildId: scripts.id, module: '' } })
  ]
  const tree = { ...runner, sections: [{ ...runner.sections[0], builds: [scripts, REPO, search], rows }] }
  const html = (patch: Partial<PanelState> = {}) => renderBody(state({ tab: 'frequent', runner: tree, ...patch }))
  const heads = (text: string) => [...text.matchAll(/c-group_name">([^<]*)</g)].map(([, name]) => name)
  assert.deepEqual(heads(html()), ['repo', 'search'])
  assert.match(html(), /you are here<[\s\S]*c-row_name">Start the DB<[\s\S]*c-group_name">repo</)
  assert.match(html(), /c-group_name">search<\/span><span class="c-group_desc">maven<[\s\S]*c-row_name">install</)
  // In the tab's order, a module's task with its module in its name.
  const names = [...html().matchAll(/c-row_name">([^<]*)</g)].map(([, name]) => name)
  assert.deepEqual(names, ['Start the DB', ':web:dev', 'lint', 'Reset', 'install'])
  assert.match(html(), /c-row_name">Reset<\/span>[\s\S]*c-row_desc">seedDB → deploy</)

  // Closed in Frequent, for this worktree only: Running keeps its own.
  const closed = [sectionNodeId('frequent', runner.sections[0], 'gradle:/repo')]
  assert.ok(!html({ sectionsClosed: closed }).includes('c-row_name">:web:dev<'))
  assert.match(html({ sectionsClosed: closed }), /data-action="section-node" data-node="frequent\|\/repo\|gradle:\/repo" aria-expanded="false"/)
  assert.ok(renderBody(state({ tab: 'running', runner: tree, sectionsClosed: closed })).includes('c-row_name">:web:dev<'))
  // A search keeps the builds, open, with only the rows that match.
  assert.deepEqual(heads(html({ query: 'web', sectionsClosed: closed })), ['repo'])
  assert.deepEqual(heads(html({ query: 'search' })), ['search'])
})
