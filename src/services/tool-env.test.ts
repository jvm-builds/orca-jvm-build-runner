import { assert, test } from 'orca/testing'
import { isWindows } from '../core/tool-run'
import { toolEnv } from './tool-env'

test('on Windows, Gradle and Maven also get the variables Orca leaves out', async () => {
  if (!isWindows()) return assert.equal(await toolEnv(), process.env)
  const { OS, USERPROFILE } = process.env
  // Every Windows has it.
  delete process.env.OS
  process.env.ACME_JDKS = 'C:\\jdks é'
  process.env.ACME_HOME = '%ACME_JDKS%\\21'
  try {
    const env = await toolEnv()
    assert.equal(env.OS, 'Windows_NT')
    assert.equal(env.ACME_HOME, 'C:\\jdks é\\21', 'a variable can be made of others')
    assert.equal(env.USERPROFILE, USERPROFILE, 'what Orca gave stays')
  } finally {
    Object.assign(process.env, OS === undefined ? {} : { OS })
    delete process.env.ACME_JDKS
    delete process.env.ACME_HOME
  }
})
