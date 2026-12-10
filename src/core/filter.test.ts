import { assert, test } from 'orca/testing'
import { MAX_MODULE_ROWS, filterProjects, trimForPanel } from './filter'
import type { ScriptProject } from './types'

const task = (name: string, group = 'build') => ({ name, command: `gradlew ${name}`, group })
const module = (name: string, names: string[]): ScriptProject => ({
  name: `:${name}`, path: `gradle:/b|:${name}`, relPath: name, tool: 'gradle',
  scripts: names.map((n) => task(n)), gradle: { buildId: '/b', taskPrefix: `:${name}:` }
})
const wide: ScriptProject = { name: 'b', path: 'gradle:/b', relPath: '.', tool: 'gradle', scripts: [task('build'), task('deploy')], gradle: { buildId: '/b', taskPrefix: '' } }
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
