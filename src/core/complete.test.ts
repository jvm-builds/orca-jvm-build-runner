import { assert, test } from 'orca/testing'
import { complete, completeLine, indexTasks, insertTask, MAX_SUGGESTIONS, notesOn } from './complete'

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
