import { assert, test } from 'orca/testing'
import { byUse, recordUsage, sharePins, shareUsage, splitKey, togglePin } from './runner-state'
import type { Worktree } from './worktrees'

const TREES: Worktree[] = ['/ws/a', '/ws/b'].map((path) => ({ id: path, name: path, path, project: 'p', projectName: null }))

test('counts runs per script', () => {
  let usage = recordUsage([], 'web::dev', 1)
  usage = recordUsage(usage, 'web::dev', 2)
  usage = recordUsage(usage, 'web::build', 3)
  assert.deepEqual([...usage].sort(byUse), [{ key: 'web::dev', count: 2, lastRunAt: 2 }, { key: 'web::build', count: 1, lastRunAt: 3 }])
})

test('pins and unpins, once each', () => {
  assert.deepEqual(togglePin(togglePin(['a'], 'b', true), 'b', true), ['a', 'b'])
  assert.deepEqual(togglePin(['a', 'b'], 'a', false), ['b'])
})

test('splits a key at its folder, whatever the script is called', () => {
  assert.deepEqual(splitKey('gradle:C:/a/build|:app::clean build'), { projectPath: 'gradle:C:/a/build|:app', script: 'clean build' })
  assert.deepEqual(splitKey('/a::ci::fast'), { projectPath: '/a', script: 'ci::fast' })
})

test('pins and counts of older versions become one per project', () => {
  const shared = sharePins(['/ws/a::dev', '/ws/b::dev', '/gone::dev', '/ws/b::test'], TREES)
  assert.deepEqual(shared, ['{p}::dev', '/gone::dev', '{p}::test'])
  assert.equal(sharePins(shared, TREES), shared, 'nothing to save the next time')

  const old = { projectPath: '/ws/a', projectName: 'a', script: 'dev' }
  const saved = [{ ...old, key: '/ws/a::dev', count: 2, lastRunAt: 5 }, { ...old, key: '/ws/b::dev', count: 3, lastRunAt: 4 }]
  const usage = shareUsage(saved, TREES)
  assert.deepEqual(usage, [{ key: '{p}::dev', count: 5, lastRunAt: 5 }])
  assert.equal(shareUsage(usage, TREES), usage)
})
