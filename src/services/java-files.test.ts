import { assert, test } from 'orca/testing'
import { createJavaFiles } from './java-files'

test('an old list answers at once while the files are listed again, for several worktrees', async () => {
  let now = 0
  const waiting: ((paths: string[]) => void)[] = []
  const files = createJavaFiles(() => now, () => new Promise((resolve) => waiting.push(resolve)))
  const first = files.list('/a')
  waiting[0](['A.java'])
  assert.deepEqual(await first, ['A.java'])
  const other = files.list('/b')
  waiting[1](['B.java'])
  await other
  assert.deepEqual(await files.list('/a'), ['A.java'])
  assert.equal(waiting.length, 2, 'the list of /b did not take the place of that of /a')

  now = 31_000
  assert.deepEqual(await files.list('/a'), ['A.java'])
  assert.deepEqual(await files.list('/a'), ['A.java'])
  assert.equal(waiting.length, 3, 'asked once')
  waiting[2](['A.java', 'New.java'])
  await new Promise((resolve) => setTimeout(resolve))
  assert.deepEqual(await files.list('/a'), ['A.java', 'New.java'])
  // Fresh ones are waited for.
  const fresh = files.list('/a', true)
  waiting[3](['Newer.java'])
  assert.deepEqual(await fresh, ['Newer.java'])
})
