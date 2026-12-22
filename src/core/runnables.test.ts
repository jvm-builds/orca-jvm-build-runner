import { assert, test } from 'orca/testing'
import { closestTo, namedExactly, runnablesOf, runnableText } from './runnables'
import type { ScriptInfo, ScriptProject, Tool } from './types'

const node = (tool: Tool, module: string, scripts: ScriptInfo[], dir = '/ws/shop'): ScriptProject => ({
  name: module ? `:${module}` : 'shop', path: `${tool}:${dir}${module && `|:${module}`}`, relPath: '.', tool, scripts, target: { buildId: `${tool}:${dir}`, module }
})
const saved = (name: string, line: string): ScriptInfo => ({ name: '@abcdefgh1', command: `gradlew ${line}`, saved: { id: 'abcdefgh1', name, line } })

const SHOP = { id: 'gradle:/ws/shop', relPath: 'shop', tool: 'gradle' as const }
const all = runnablesOf(
  [
    node('gradle', '', [saved('Deploy shop and restart the server', ':app:deploy'), { name: 'test', command: 'gradlew test' }]),
    node('gradle', 'app', [
      { name: 'test', command: 'gradlew :app:test', description: 'Runs the unit tests.' },
      { name: 'deploy', command: 'gradlew :app:deploy', description: 'Copies the app to the server.' },
      { name: 'flywayMigrate', command: 'gradlew :app:flywayMigrate' }
    ])
  ],
  [SHOP]
)
const names = (some: readonly { name: string }[]) => some.map((one) => one.name)

test('names what can run as the tool does, saved commands first', () => {
  assert.deepEqual(names(all), ['Deploy shop and restart the server', 'test', ':app:test', ':app:deploy', ':app:flywayMigrate'])
  const maven = runnablesOf([node('maven', 'app', [{ name: 'test', command: 'mvnw -pl app -am test' }])], [{ id: 'maven:/ws/shop', relPath: '.', tool: 'maven' }])
  assert.deepEqual(names(maven), ['-pl app -am test'])
})

test('only an exact name counts, however it is written', () => {
  for (const asked of [':app:test', 'app:test', './gradlew :app:test', ':APP:Test']) assert.deepEqual(names(namedExactly(all, asked)), [':app:test'], asked)
  assert.deepEqual(names(namedExactly(all, 'deploy  shop and restart the SERVER')), ['Deploy shop and restart the server'])
  for (const asked of ['deploy shop', 'deploy', ':app:tes', '']) assert.deepEqual(namedExactly(all, asked), [], asked)
})

test('a Maven goal of one module is one thing to run, though two rows have it', () => {
  const goal = { name: 'flyway:migrate', command: 'mvnw -pl app flyway:migrate' }
  const maven = runnablesOf([node('maven', '', [goal]), node('maven', 'app', [goal])], [{ id: 'maven:/ws/shop', relPath: '.', tool: 'maven' }])
  assert.deepEqual(names(namedExactly(maven, '-pl app flyway:migrate')), ['-pl app flyway:migrate'])
})

test('a saved command hides the tasks of the same name', () => {
  const both = runnablesOf([node('gradle', '', [saved('test', ':app:test'), { name: 'test', command: 'gradlew test' }])], [SHOP])
  assert.deepEqual(namedExactly(both, 'test').map((one) => one.saved), [true])
})

test('words find what they are about, the best first', () => {
  assert.equal(closestTo(all, 'deploy shop')[0].name, 'Deploy shop and restart the server')
  // As good a match: the person's own command comes first.
  assert.deepEqual(names(closestTo(all, 'deploy')), ['Deploy shop and restart the server', ':app:deploy'])
  assert.equal(closestTo(all, 'migrate the database')[0].name, ':app:flywayMigrate')
  assert.deepEqual(closestTo(all, 'billing'), [])
})

test('a module that is the word comes before one that only starts with it, and fewer words are left out', () => {
  const modules = runnablesOf(
    [
      node('gradle', '', [{ name: 'deployToServer', command: 'gradlew deployToServer' }, { name: 'clean', command: 'gradlew clean' }]),
      node('gradle', 'orders', [{ name: 'test', command: 'gradlew :orders:test' }, { name: 'deployToServer', command: 'gradlew :orders:deployToServer' }]),
      node('gradle', 'orders_admin', [{ name: 'test', command: 'gradlew :orders_admin:test' }])
    ],
    [SHOP]
  )
  assert.deepEqual(names(closestTo(modules, 'orders test')), [':orders:test', ':orders_admin:test'])
  // All three words, then none of those with fewer.
  assert.deepEqual(names(closestTo(modules, 'deploy orders server')), [':orders:deployToServer'])
  assert.deepEqual(names(closestTo(modules, 'deploy server')), ['deployToServer', ':orders:deployToServer'])
})

test('a line says what a saved command runs, and which build when there are several', () => {
  assert.equal(runnableText(all[0], 1), '- Deploy shop and restart the server (saved command: gradlew :app:deploy)')
  assert.equal(runnableText(all[2], 2), '- :app:test - Runs the unit tests. [build: shop]')
})

test('a folder with a Gradle and a Maven build: the tool tells them apart', () => {
  const two = runnablesOf(
    [node('gradle', '', [{ name: 'test', command: 'gradlew test' }]), node('maven', '', [{ name: 'test', command: 'mvnw test' }])],
    [{ ...SHOP, relPath: '.' }, { id: 'maven:/ws/shop', relPath: '.', tool: 'maven' }]
  )
  assert.deepEqual(namedExactly(two, 'test').map((one) => one.build), ['. (gradle)', '. (maven)'])
})
