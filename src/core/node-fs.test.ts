import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { assert, test } from 'orca/testing'
import { scanFs } from './node-fs'

// A folder of its own: other test files write into the fixtures while this one lists them.
test('reads files and folders; what is missing is null or empty', () => {
  const root = `${tmpdir().replace(/\\/g, '/')}/orca-node-fs-${Date.now().toString(36)}`
  try {
    mkdirSync(`${root}/gradle`, { recursive: true })
    writeFileSync(`${root}/settings.gradle`, "includeFlat 'tools'\n")
    const fs = scanFs()
    assert.match(fs.readText(`${root}/settings.gradle`) ?? '', /includeFlat/)
    assert.equal(fs.readText(`${root}/nope.json`), null)
    assert.equal(fs.readText(`${root}/nope/settings.gradle`), null)
    assert.deepEqual(fs.listDirs(root), ['gradle'])
    assert.deepEqual(fs.listFiles?.(root), ['settings.gradle'])
    assert.deepEqual(fs.listDirs(`${root}/nope`), [])
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})
