import { assert, test } from 'orca/testing'
import { scanFs } from './node-fs'

const ROOT = decodeURIComponent(new URL('../fixtures/gradle/shop', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1')

test('reads files and folders; what is missing is null or empty', () => {
  const fs = scanFs()
  assert.match(fs.readText(`${ROOT}/settings.gradle`) ?? '', /includeFlat/)
  assert.equal(fs.readText(`${ROOT}/nope.json`), null)
  assert.equal(fs.readText(`${ROOT}/nope/settings.gradle`), null)
  assert.deepEqual(fs.listDirs(ROOT), ['gradle'])
  assert.deepEqual(fs.listDirs(`${ROOT}/nope`), [])
})
