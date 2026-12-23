import { assert, test } from 'orca/testing'
import { MAX_ANSWER_BYTES, MAX_MODULE_ROWS, filterProjects, postOf, trimForPanel } from './filter'
import type { ScriptProject } from './types'

const task = (name: string, group = 'build') => ({ name, command: `gradlew ${name}`, group })
const module = (name: string, names: string[]): ScriptProject => ({
  name: `:${name}`, path: `gradle:/b|:${name}`, relPath: name, tool: 'gradle',
  scripts: names.map((n) => task(n)), target: { buildId: 'gradle:/b', module: name }
})
const wide: ScriptProject = { name: 'b', path: 'gradle:/b', relPath: '.', tool: 'gradle', scripts: [task('build'), task('deploy')], target: { buildId: 'gradle:/b', module: '' } }
const PROJECTS = [wide, module('orders', ['build', 'deploy', 'test']), module('lib', ['build', 'test'])]

test('collapsed modules send only their count', () => {
  const { projects, truncated } = trimForPanel(PROJECTS, {})
  assert.equal(truncated, false)
  assert.deepEqual(projects.map((p) => [p.name, p.scripts.map((s) => s.name), p.taskCount]), [
    ['b', ['build', 'deploy'], undefined],
    [':orders', [], 3],
    [':lib', [], 2]
  ])
})

test('open modules send every task; a search sends the matches of every module', () => {
  const open = trimForPanel(PROJECTS, { open: ['gradle:/b|:orders'] }).projects
  assert.deepEqual(open[1].scripts.map((s) => s.name), ['build', 'deploy', 'test'])
  const found = trimForPanel(PROJECTS, { query: 'depl' }).projects
  assert.deepEqual(found.map((p) => p.scripts.map((s) => s.name)), [['build', 'deploy'], ['deploy'], []])
  assert.deepEqual(filterProjects(found, 'depl').map((p) => p.name), ['b', ':orders'])
})

test('stops at MAX_MODULE_ROWS and says so', () => {
  const many = Array.from({ length: 40 }, (_, i) => module(`m${i}`, Array.from({ length: 100 }, (_, j) => `task${j}`)))
  const { projects, truncated } = trimForPanel(many, { query: 'task' })
  assert.equal(truncated, true)
  assert.equal(projects.reduce((n, p) => n + p.scripts.length, 0), MAX_MODULE_ROWS)
})

test('an answer stays under what Orca takes, whatever its rows hold, build-wide ones too', () => {
  const long = (count: number) => Array.from({ length: count }, (_, i) => `tâche${i}${'é'.repeat(300)}`)
  const many = [{ ...wide, scripts: long(400).map((name) => task(name)) }, module('orders', long(2000)), module('lib', ['build'])]
  const { projects, truncated } = trimForPanel(many, { open: ['gradle:/b|:orders'] })
  const bytes = new TextEncoder().encode(JSON.stringify(projects)).length
  assert.equal(truncated, true)
  assert.ok(bytes <= MAX_ANSWER_BYTES && bytes > MAX_ANSWER_BYTES * 0.9, String(bytes))
  assert.deepEqual(projects.map((p) => p.taskCount), [undefined, 2000, 1])
  const huge = trimForPanel([{ ...wide, scripts: long(5000).map((name) => task(name)) }], {})
  assert.ok(huge.truncated && huge.projects[0].scripts.length < 5000)
})

test('a state too big for a post is asked for instead', () => {
  assert.deepEqual(postOf({ a: 1 }), { a: 1 })
  assert.equal(postOf({ a: 'é'.repeat(110 * 1024) }), null)
})
