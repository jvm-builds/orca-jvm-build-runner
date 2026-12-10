import { assert, test } from 'orca/testing'
import { expandKey, shareKey, worktreeOf, type Worktree } from './worktrees'

const tree = (path: string, project: string): Worktree => ({ id: path, name: path, path, project, projectName: null })
const TREES = [tree('C:/ws/shop/master', 'git:shop'), tree('C:/ws/shop/fix', 'git:shop'), tree('C:/ws', 'C:/ws'), tree('C:/ws/shop/fix-2', 'git:other')]

test('a key is shared by the worktrees of its project, and only them', () => {
  for (const at of ['', '/web', '/web/deep']) {
    const shared = shareKey(`C:/ws/shop/fix${at}::dev`, TREES)
    assert.equal(shared, `{git:shop}${at}::dev`)
    assert.deepEqual(expandKey(shared, TREES), [`C:/ws/shop/master${at}::dev`, `C:/ws/shop/fix${at}::dev`])
  }
  const gradle = shareKey('gradle:C:/ws/shop/master/build|:app::clean build', TREES)
  assert.equal(gradle, 'gradle:{git:shop}/build|:app::clean build')
  assert.equal(expandKey(gradle, TREES)[1], 'gradle:C:/ws/shop/fix/build|:app::clean build')
  assert.equal(shareKey('gradle:C:/ws/shop/master|:app::test', TREES), 'gradle:{git:shop}|:app::test')
  const maven = shareKey('maven:C:/ws/shop/master|:libs/core::flyway:info', TREES)
  assert.deepEqual([maven, expandKey(maven, TREES)[1]], ['maven:{git:shop}|:libs/core::flyway:info', 'maven:C:/ws/shop/fix|:libs/core::flyway:info'])
})

test('the deepest worktree owns a key, and folders that only start alike do not match', () => {
  assert.equal(worktreeOf('C:/ws/shop/fix-2/web::dev', TREES)?.project, 'git:other')
  assert.equal(worktreeOf('C:/ws/tool::dev', TREES)?.project, 'C:/ws')
  assert.equal(worktreeOf('C:/ws-other::dev', TREES), undefined)
})

test('sharing twice changes nothing; a folder Orca no longer lists keeps its key', () => {
  const shared = shareKey('C:/ws/shop/fix::dev', TREES)
  assert.equal(shareKey(shared, TREES), shared)
  assert.equal(shareKey('D:/gone::dev', TREES), 'D:/gone::dev')
  assert.deepEqual(expandKey('D:/gone::dev', TREES), ['D:/gone::dev'])
  assert.deepEqual(expandKey('{git:removed}::dev', TREES), [])
})
