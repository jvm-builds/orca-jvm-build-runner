import { assert, test } from 'orca/testing'
import { buildSections, type SectionNode, type SectionsInput } from './sections'
import type { RunEntry } from './types'
import type { Worktree } from './worktrees'

const tree = (name: string, project = 'shop', path = `/ws/${name}`): Worktree => ({ id: `id-${name}`, name, path, project, projectName: project })
const [master, fix, tool] = [tree('master'), tree('fix'), tree('tool', 'other')]

/** Every worktree has a module :app, which takes any task, and a package.json with `dev`; only master has `old`. */
const nodesOf = ({ path }: Worktree): Map<string, SectionNode> =>
  new Map<string, SectionNode>([
    [`gradle:${path}|:app`, { name: ':app', packageManager: 'gradle', gradle: { buildId: path, taskPrefix: ':app:' }, place: '', scriptOf: (task) => ({ command: `gradlew :app:${task}` }) }],
    [`${path}/web`, { name: 'web', packageManager: 'npm', place: 'web', scriptOf: (script) => (script === 'dev' || (script === 'old' && path === master.path) ? { command: 'vite' } : null) }],
    // A build, with one saved command.
    [`gradle:${path}`, {
      name: 'shop', packageManager: 'gradle', gradle: { buildId: path, taskPrefix: '' }, place: '',
      scriptOf: (script) => (script === '@reset0001' ? { command: 'gradlew :a:x && gradlew :a:y', title: 'Reset', place: 'x → y' } : script.startsWith('@') ? null : { command: `gradlew ${script}` })
    }]
  ])

const run = (one: Worktree, node: string, script: string, startedAt: number, ended?: number): RunEntry => ({
  id: 'run00001', key: `${node}::${script}`, projectPath: node, projectName: 'web', script, tool: 'npm', terminalId: 't', workspaceId: one.id,
  command: 'saved command', startedAt, ...(ended === undefined ? {} : { finishedAt: startedAt + 1, exitCode: ended })
})

const used = (key: string, count: number) => ({ key, count, lastRunAt: 1 })

const sectionsOf = (patch: Partial<SectionsInput>) =>
  buildSections({ worktrees: [tool, master, fix], current: fix, runs: [], pins: [], usage: [], limit: 5, nodesOf, ...patch })
const rowsOf = (patch: Partial<SectionsInput>) => sectionsOf(patch).map((section) => [section.name, section.rows.map((row) => row.script)])

test('the focused worktree first, then those of its project; others only with a run listed', () => {
  const pins = ['gradle:{shop}|:app::deploy']
  assert.deepEqual(sectionsOf({ pins }).map(({ name, hint }) => [name, hint]), [['fix', 'you are here'], ['master', '']])
  const elsewhere = run(tool, '/ws/tool/web', 'dev', 1, 0)
  assert.deepEqual(sectionsOf({ pins, runs: [elsewhere] }).map(({ name, hint }) => [name, hint]), [['fix', 'you are here'], ['master', ''], ['tool', 'other']])
  assert.deepEqual(sectionsOf({ pins, current: null }).map(({ name }) => name), [], 'no focused worktree and nothing running')
})

test('a pinned or used script shows in every worktree that has it, ready to run there', () => {
  const sections = sectionsOf({ pins: ['gradle:{shop}|:app::deploy'], usage: [used('{shop}/web::old', 3)] })
  assert.deepEqual(sections.map((section) => section.rows), [
    [{
      key: 'gradle:/ws/fix|:app::deploy', workspaceId: 'id-fix', projectPath: 'gradle:/ws/fix|:app', projectName: ':app', packageManager: 'gradle',
      gradle: { buildId: '/ws/fix', taskPrefix: ':app:' }, script: 'deploy', command: 'gradlew :app:deploy', place: '', count: 0, pinned: true
    }],
    [
      { ...sections[1].rows[0], key: 'gradle:/ws/master|:app::deploy', workspaceId: 'id-master' },
      { key: '/ws/master/web::old', workspaceId: 'id-master', projectPath: '/ws/master/web', projectName: 'web', packageManager: 'npm', script: 'old', command: 'vite', place: 'web', count: 3, pinned: false }
    ]
  ])
})

test('in a section: what runs, the pins, the most used up to the limit, then what ended', () => {
  const app = (one: Worktree) => `gradle:${one.path}|:app`
  const usage = [used('gradle:{shop}|:app::rare', 1), used('gradle:{shop}|:app::often', 9), used('gradle:{shop}|:app::deploy', 5), used('gradle:{shop}|:app::test', 3)]
  const runs = [run(fix, app(fix), 'ended', 1, 1), run(fix, app(fix), 'first', 2), run(fix, app(fix), 'second', 3), run(fix, app(fix), 'often', 1, 0)]
  assert.deepEqual(rowsOf({ pins: ['gradle:{shop}|:app::deploy'], usage, runs, limit: 2 }), [
    ['fix', ['second', 'first', 'deploy', 'often', 'test', 'ended']],
    ['master', ['deploy', 'often', 'test']]
  ])
})

test('a run stays listed when its script or its worktree is gone', () => {
  const [section, lost] = sectionsOf({ runs: [run(fix, '/ws/fix/web', 'removed', 1), run(tree('deleted'), '/ws/deleted/web', 'dev', 2)] })
  assert.deepEqual(section.rows.map((row) => [row.script, row.command]), [['removed', 'saved command']])
  assert.deepEqual([lost.name, lost.rows.map((row) => row.key)], ['Other workspaces', ['/ws/deleted/web::dev']])
})

test('a saved command shows in every worktree under its name; one typed to run once only while its run is listed', () => {
  const sections = sectionsOf({ pins: ['gradle:{shop}::@reset0001', 'gradle:{shop}::@deleted01'] })
  assert.deepEqual(sections.map(({ rows }) => rows.map(({ script, title, place }) => [script, title, place])), [[['@reset0001', 'Reset', 'x → y']], [['@reset0001', 'Reset', 'x → y']]])
  const line = ':a:x && :a:y'
  const typed = { ...run(fix, 'gradle:/ws/fix', line, 1), line, tool: 'gradle' as const, gradle: { buildId: '/ws/fix', taskPrefix: '', wrapperDir: null } }
  assert.deepEqual(sectionsOf({ runs: [typed] })[0].rows.map(({ script, title, command }) => [script, title, command]), [[line, undefined, 'saved command']])
})

test('worktrees with the same name are told apart by their folder, and a folder listed twice is one section', () => {
  const twin = { ...tree('master-2'), name: 'master' }
  const again = { ...fix, id: 'id-again' }
  const pins = ['{shop}/web::dev']
  assert.deepEqual(sectionsOf({ worktrees: [master, twin, fix, again], pins }).map(({ name, hint }) => [name, hint]), [['fix', 'you are here'], ['master', 'master'], ['master', 'master-2']])
})
