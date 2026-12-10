import { assert, test } from 'orca/testing'
import { scanFs } from './node-fs'

const ROOT = decodeURIComponent(new URL('../fixtures/monorepo', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1')

test('reads files and folders; what is missing is null or empty', () => {
  const fs = scanFs()
  assert.match(fs.readText(`${ROOT}/package.json`) ?? '', /"scripts"/)
  assert.equal(fs.readText(`${ROOT}/nope.json`), null)
  assert.equal(fs.readText(`${ROOT}/nope/package.json`), null)
  assert.deepEqual(fs.listDirs(ROOT).sort(), ['api', 'apps'])
  assert.deepEqual(fs.listDirs(`${ROOT}/nope`), [])
})
