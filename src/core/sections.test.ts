import { assert, test } from 'orca/testing'
import { buildSections, type SectionNode, type SectionsInput } from './sections'
import type { RunEntry } from './types'
import type { Worktree } from './worktrees'

const tree = (name: string, project = 'shop', path = `/ws/${name}`): Worktree => ({ id: `id-${name}`, name, path, project, projectName: project })
const [master, fix, tool] = [tree('master'), tree('fix'), tree('tool', 'other')]

const nodeOf = (path: string, module: string): [string, SectionNode] => [
  `gradle:${path}|:${module}`,
  { name: `:${module}`, tool: 'gradle', gradle: { buildId: path, taskPrefix: `:${module}:` }, place: '', scriptOf: (task) => ({ command: `gradlew :${module}:${task}` }) }
]

/** Every worktree has a module :app; only master has :old. A module takes any task. */
const nodesOf = ({ path }: Worktree): Map<string, SectionNode> =>
  new Map<string, SectionNode>([
    nodeOf(path, 'app'),
    ...(path === master.path ? [nodeOf(path, 'old')] : []),
    // The build, with one saved command.
    [`gradle:${path}`, {
      name: 'shop', tool: 'gradle', gradle: { buildId: path, taskPrefix: '' }, place: '',
      scriptOf: (script) => (script === '@reset0001' ? { command: 'gradlew :a:x && gradlew :a:y', title: 'Reset', place: 'x → y' } : script.startsWith('@') ? null : { command: `gradlew ${script}` })
    }]
  ])

const run = (one: Worktree, node: string, script: string, startedAt: number, ended?: number): RunEntry => ({
  id: 'run00001', key: `${node}::${script}`, projectPath: node, projectName: ':app', script, tool: 'gradle', gradle: { buildId: one.path, taskPrefix: ':app:', wrapperDir: null },
  terminalId: 't', workspaceId: one.id, command: 'saved command', startedAt, ...(ended === undefined ? {} : { finishedAt: startedAt + 1, exitCode: ended })
})

const used = (key: string, count: number) => ({ key, count, lastRunAt: 1 })

const sectionsOf = (patch: Partial<SectionsInput>) =>
  buildSections({ worktrees: [tool, master, fix], current: fix, runs: [], pins: [], usage: [], limit: 5, nodesOf, ...patch })
const rowsOf = (patch: Partial<SectionsInput>) => sectionsOf(patch).map((section) => [section.name, section.rows.map((row) => row.script)])

test('the focused worktree first, then those of its project; others only with a run listed', () => {
  const pins = ['gradle:{shop}|:app::deploy']
  assert.deepEqual(sectionsOf({ pins }).map(({ name, hint }) => [name, hint]), [['fix', 'you are here'], ['master', '']])
  const elsewhere = run(tool, 'gradle:/ws/tool|:app', 'dev', 1, 0)
  assert.deepEqual(sectionsOf({ pins, runs: [elsewhere] }).map(({ name, hint }) => [name, hint]), [['fix', 'you are here'], ['master', ''], ['tool', 'other']])
  assert.deepEqual(sectionsOf({ pins, current: null }).map(({ name }) => name), [], 'no focused worktree and nothing running')
})

test('a pinned or used task shows in every worktree that has it, ready to run there', () => {
  const sections = sectionsOf({ pins: ['gradle:{shop}|:app::deploy'], usage: [used('gradle:{shop}|:old::dev', 3)] })
  assert.deepEqual(sections.map((section) => section.rows), [
    [{
      key: 'gradle:/ws/fix|:app::deploy', workspaceId: 'id-fix', projectPath: 'gradle:/ws/fix|:app', projectName: ':app', tool: 'gradle',
      gradle: { buildId: '/ws/fix', taskPrefix: ':app:' }, script: 'deploy', command: 'gradlew :app:deploy', place: '', count: 0, pinned: true
    }],
    [
      { ...sections[0].rows[0], key: 'gradle:/ws/master|:app::deploy', workspaceId: 'id-master', projectPath: 'gradle:/ws/master|:app', gradle: { buildId: '/ws/master', taskPrefix: ':app:' } },
      {
        key: 'gradle:/ws/master|:old::dev', workspaceId: 'id-master', projectPath: 'gradle:/ws/master|:old', projectName: ':old', tool: 'gradle',
        gradle: { buildId: '/ws/master', taskPrefix: ':old:' }, script: 'dev', command: 'gradlew :old:dev', place: '', count: 3, pinned: false
      }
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

test('a run stays listed when its module or its worktree is gone', () => {
  const [section, lost] = sectionsOf({ runs: [run(fix, 'gradle:/ws/fix|:gone', 'removed', 1), run(tree('deleted'), 'gradle:/ws/deleted|:app', 'dev', 2)] })
  assert.deepEqual(section.rows.map((row) => [row.script, row.command]), [['removed', 'saved command']])
  assert.deepEqual([lost.name, lost.rows.map((row) => row.key)], ['Other workspaces', ['gradle:/ws/deleted|:app::dev']])
})

test('a saved command shows in every worktree under its name; one typed to run once only while its run is listed', () => {
  const sections = sectionsOf({ pins: ['gradle:{shop}::@reset0001', 'gradle:{shop}::@deleted01'] })
  assert.deepEqual(sections.map(({ rows }) => rows.map(({ script, title, place }) => [script, title, place])), [[['@reset0001', 'Reset', 'x → y']], [['@reset0001', 'Reset', 'x → y']]])
  const line = ':a:x && :a:y'
  const typed = { ...run(fix, 'gradle:/ws/fix', line, 1), line, gradle: { buildId: '/ws/fix', taskPrefix: '', wrapperDir: null } }
  assert.deepEqual(sectionsOf({ runs: [typed] })[0].rows.map(({ script, title, command }) => [script, title, command]), [[line, undefined, 'saved command']])
})

test('worktrees with the same name are told apart by their folder, and a folder listed twice is one section', () => {
  const twin = { ...tree('master-2'), name: 'master' }
  const again = { ...fix, id: 'id-again' }
  const pins = ['gradle:{shop}|:app::dev']
  assert.deepEqual(sectionsOf({ worktrees: [master, twin, fix, again], pins }).map(({ name, hint }) => [name, hint]), [['fix', 'you are here'], ['master', 'master'], ['master', 'master-2']])
})
