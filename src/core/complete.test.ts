import { assert, test } from 'orca/testing'
import type { MavenBuild } from './build'
import { complete, completeLine, indexMaven, indexTasks, insertTask, MAX_SUGGESTIONS, notesOn } from './complete'

const task = (name: string, group = '') => ({ name, group, description: '' })
const DEPLOY = task('deployToStaging', 'shop-build')
const index = indexTasks({
  '': [task('wrapper')],
  orders: [task('build'), task('seedDB'), task('seedDBs'), DEPLOY],
  orders_admin: [task('build'), task('seedDB'), DEPLOY],
  'apps:web': [task('build'), task('test')]
})

/** Suggestions with the cursor at the "|". */
const at = (text: string, module: string | null = null, used: string[] = []) => complete(index, text.replace('|', ''), text.indexOf('|'), module, used)
const paths = (text: string, module: string | null = null) => at(text, module).items.map((item) => item.path)

test('part of a name is enough, with or without the module', () => {
  assert.deepEqual(paths('ord seed|').slice(0, 2), [':orders:seedDB', ':orders:seedDBs'])
  assert.deepEqual(paths(':orders:see|').slice(0, 2), [':orders:seedDB', ':orders:seedDBs'])
  assert.deepEqual(paths('admin depl|'), [':orders_admin:deployToStaging'])
  assert.deepEqual(paths('STAGING|'), [':orders:deployToStaging', ':orders_admin:deployToStaging'])
  assert.deepEqual(paths('web t|')[0], ':apps:web:test')
  assert.deepEqual(paths(':apps:web:|'), [':apps:web:test', ':apps:web:build'].sort((a, b) => a.length - b.length))
  assert.deepEqual(paths('nothing|'), [])
})

test('the tasks of the module the editor was opened from come first', () => {
  assert.equal(paths('seedDB|')[0], ':orders:seedDB')
  assert.equal(paths('seedDB|', 'orders_admin')[0], ':orders_admin:seedDB')
})

test('each step is completed on its own, and options are left alone', () => {
  assert.equal(paths(':orders:seedDB && :orders:depl|')[0], ':orders:deployToStaging')
  assert.equal(paths(':orders:seedDB &&depl|')[0], ':orders:deployToStaging')
  assert.deepEqual(paths(':orders:build --offl|'), [])
  assert.deepEqual(paths(':orders:build --tests ini|'), [])
  assert.equal(paths(':orders:build -x :apps:web:te|')[0], ':apps:web:test', 'a task to leave out is one too')
})

test('a suggestion replaces what was typed for it, and only that', () => {
  const pick = (text: string) => {
    const line = text.replace('|', '')
    const found = at(text)
    const next = insertTask(line, found, found.items[0].path)
    return `${next.line.slice(0, next.cursor)}|${next.line.slice(next.cursor)}`
  }
  assert.equal(pick('ord seed|'), ':orders:seedDB |')
  assert.equal(pick(':orders:seedDB && ord depl|'), ':orders:seedDB && :orders:deployToStaging |')
  assert.equal(pick('ord seed| && :orders:build'), ':orders:seedDB |&& :orders:build')
  assert.equal(pick(':orders:build admin depl|'), ':orders:build :orders_admin:deployToStaging |', 'the task before it stays')
})

test('a whole task leaves nothing to pick unasked; before typing, the tasks run most', () => {
  assert.equal(at(':orders:seedDB|').done, true)
  assert.equal(at(':orders:seed|').done, false)
  const empty = at(':orders:seedDB && |', null, [':orders:deployToStaging', ':gone:task'])
  assert.deepEqual([empty.items.map((item) => item.path), empty.done], [[':orders:deployToStaging'], true])
})

test('only the best matches are sent, with how many more there are', () => {
  const many = indexTasks(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`m${i}`, [task('build')]])))
  const found = complete(many, 'build', 5, null)
  assert.deepEqual([found.items.length, found.more], [MAX_SUGGESTIONS, 30 - MAX_SUGGESTIONS])
})

test('a line is saved with full paths, as Gradle writes them', () => {
  assert.equal(completeLine(index, './gradlew seeddb && orders_admin:build -x test', 'orders'), ':orders:seedDB && :orders_admin:build -x test')
  assert.equal(completeLine(index, 'build', null), 'build')
  assert.equal(completeLine(index, ':new:task --tests "a b"', null), ':new:task --tests "a b"')
})

test('notes: tasks Gradle did not list, and names that run in several modules', () => {
  assert.deepEqual(notesOn(index, ':orders:seedDb && :orders:deploi', null, true), ['Gradle did not list :orders:deploi.'])
  assert.deepEqual(notesOn(index, 'build', null, true), ['build runs in all 3 modules that have it.'])
  assert.deepEqual(notesOn(index, 'build', 'orders', true), [])
  assert.deepEqual(notesOn(index, ':orders:deploi', null, false), [], 'without the full list, nobody knows')
  const typing = (text: string) => notesOn(index, text.replace('|', ''), null, true, at(text))
  assert.deepEqual(typing(':orders:deploi|'), [], 'still being typed')
  assert.deepEqual(typing(':orders:deploi && ord seed|'), ['Gradle did not list :orders:deploi.'], 'both words are the search')
})

const goal = (name: string, ...paths: string[]) => [name, { task: task(name), paths: new Set(paths) }] as const
const JAVA: MavenBuild = {
  tool: 'maven', id: 'maven:/r', dir: '/r', name: 'shop', relPath: '.', wrapperDir: null, tasks: {}, missing: [], profiles: ['dev', 'e2e'], jvm: { kind: 'argLine', argLine: '' },
  modules: ['app', 'core', 'libs/pricing', 'libs/stock'].map((path) => ({ path, name: `shop-${path.split('/').pop()}`, dir: `/r/${path}`, relPath: path, pom: `/r/${path}/pom.xml`, below: [], profile: null })),
  goals: new Map([goal('exec:java', 'core'), goal('flyway:info', 'app', 'core'), goal('spring-boot:run', 'app'), goal('versions:set', '', 'app', 'core', 'libs/pricing', 'libs/stock'), goal('site:run', '')])
}
/** The same for Maven, with the line a pick of the first suggestion makes. */
const mvn = (text: string, module: string | null = null, used: string[] = []) => {
  const line = text.replace('|', '')
  const found = complete(indexMaven(JAVA, module), line, text.indexOf('|'), module, used)
  const next = found.items.length > 0 ? insertTask(line, found, found.items[0].path) : { line, cursor: text.indexOf('|') }
  return { ...found, paths: found.items.map((item) => item.path), picked: `${next.line.slice(0, next.cursor)}|${next.line.slice(next.cursor)}` }
}

test('Maven: every phase and the goals of the poms, by any part of their name', () => {
  assert.deepEqual(mvn('inst|').items.map((item) => [item.path, item.group]), [['install', 'phase']])
  assert.deepEqual(mvn('clean pack|').picked, 'clean package |')
  assert.deepEqual(mvn('boot run|').picked, 'spring-boot:run |')
  assert.deepEqual(mvn('flyway:|').paths, ['flyway:info'])
  assert.equal(mvn('test-c|').paths[0], 'test-compile', 'one that rows do not show')
  assert.deepEqual(mvn('info -Dx=y && java|').picked, 'info -Dx=y && exec:java |')
  assert.equal(mvn('test|').done, true)
  const groups = Object.fromEntries(['java|', 'info|', 'boot run|', 'set|', 'site run|'].flatMap((text) => mvn(text).items).map((item) => [item.path, item.group]))
  assert.deepEqual(groups, { 'exec:java': 'shop-core', 'flyway:info': '2 modules', 'spring-boot:run': 'shop-app', 'versions:set': '4 modules', 'site:run': 'root project' })
})

test('Maven: what the module of the editor has comes first, and what was run most before anything is typed', () => {
  assert.equal(mvn('run|').paths[0], 'site:run')
  assert.equal(mvn('run|', 'app').paths[0], 'spring-boot:run')
  assert.deepEqual(mvn('clean |', null, ['spring-boot:run', '@reset0001', 'test']).paths, ['spring-boot:run', 'test'])
})

test('Maven: modules after -pl, and profiles after -P', () => {
  assert.deepEqual(mvn('-pl |').paths, ['app', 'core', 'libs/pricing', 'libs/stock'])
  assert.deepEqual(mvn('-pl |').items[2], { path: 'libs/pricing', group: 'shop-pricing' })
  assert.equal(mvn('-pl pri| test').picked, '-pl libs/pricing |test')
  assert.equal(mvn('test -pl app,sto|').picked, 'test -pl app,libs/stock |')
  assert.equal(mvn('-pl co|,app test').picked, '-pl core,|app test')
  assert.equal(mvn('-pl !:shop-co|').picked, '-pl !core |')
  assert.equal(mvn('-rf libs/st|').picked, '-rf libs/stock |')
  assert.deepEqual(mvn('-P |').paths, ['dev', 'e2e'])
  assert.equal(mvn('test -Pdev,e|').picked, 'test -Pdev,e2e |')
  assert.deepEqual([mvn('-P dev|').done, mvn('-P de|').done], [true, false])
  for (const other of ['-pl app && |', '-T |', '-am|', '-pl zzz|']) assert.deepEqual(mvn(other).paths, [], other)
  assert.deepEqual(paths(':orders:build -P |'), [], 'not with Gradle')
})

test('Maven: a line is spelled as Maven does; a phase that does not exist is said, as goals can be of any plugin', () => {
  const all = indexMaven(JAVA, null)
  assert.equal(completeLine(all, 'mvn CLEAN Test-Compile && Flyway:Info -Dx=Y', null), 'clean test-compile && flyway:info -Dx=Y')
  assert.deepEqual(notesOn(all, 'packag && clean dependency:tree', null, true), ['Maven has no phase named packag.'])
  assert.deepEqual(notesOn(all, 'verify flyway:info -pl app', 'app', false), [])
})
