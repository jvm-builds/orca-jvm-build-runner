import { assert, test } from 'orca/testing'
import { findWrapperDir, normalize, relativeTo } from './folders'
import { memoryFs } from '../fixtures/memory-fs'

test('paths are written one way', () => {
  assert.equal(normalize('C:\\ws\\app\\..\\lib\\'), 'C:/ws/lib')
  assert.equal(normalize('./libs//core/.'), 'libs/core')
  assert.equal(normalize('../core'), '../core', 'a module next to the build')
  assert.equal(normalize('//server/share/x/../y'), '//server/share/y')
  assert.deepEqual([relativeTo('/ws', '/ws'), relativeTo('/ws', '/ws/a/b'), relativeTo('/ws', '/other')], ['.', 'a/b', '../other'])
})

test('the wrapper of a build is its own, else the nearest one up to the workspace root', () => {
  const fs = memoryFs({ '/mvnw': '', '/ws/mvnw.cmd': '', '/ws/a/mvnw': '', '/ws/a/b/pom.xml': '', '/ws/c/pom.xml': '' })
  const find = (dir: string, root = '/ws') => findWrapperDir(fs, dir, root, ['mvnw', 'mvnw.cmd'])
  assert.deepEqual([find('/ws/a'), find('/ws/a/b'), find('/ws/c')], ['/ws/a', '/ws/a', '/ws'])
  assert.equal(find('/ws/c', '/ws/c'), null, 'never outside the workspace')
})
