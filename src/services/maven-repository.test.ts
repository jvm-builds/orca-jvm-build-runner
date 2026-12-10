import { rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { assert, test } from 'orca/testing'
import { writeJar } from '../fixtures/jar'
import { ensureDir } from './cache-dir'
import { readFromJar } from './jar'
import { createMavenRepositories } from './maven-repository'

const DIR = `${tmpdir().replace(/\\/g, '/')}/orca-jvm-build-runner-m2-${Date.now().toString(36)}`
// Never the real ~/.m2.
process.env.USERPROFILE = process.env.HOME = `${DIR}/home`

const description = (prefix: string, goal = 'run') => `<plugin><goalPrefix>${prefix}</goalPrefix><mojos><mojo><goal>${goal}</goal></mojo></mojos></plugin>`
/** Puts a plugin in a repository; answers with its jar. */
const install = (repository: string, version: string, text = description(`v${version}`)): string => {
  const dir = `${repository}/org/acme/acme-maven-plugin/${version}`
  ensureDir(dir)
  writeJar(`${dir}/acme-maven-plugin-${version}.jar`, { 'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0', 'META-INF/maven/plugin.xml': text })
  return `${dir}/acme-maven-plugin-${version}.jar`
}

test('reads a file out of a jar, and nothing from what is none', () => {
  ensureDir(DIR)
  const jar = `${DIR}/some.jar`
  writeJar(jar, { 'a.txt': 'short', 'META-INF/é.txt': 'long '.repeat(5000), 'stored.txt': 'as it is' }, ['stored.txt'])
  assert.equal(readFromJar(jar, 'a.txt'), 'short')
  assert.equal(readFromJar(jar, 'stored.txt'), 'as it is')
  assert.equal(readFromJar(jar, 'b.txt'), null)
  assert.equal(readFromJar(`${DIR}/none.jar`, 'a.txt'), null)
  for (const [i, content] of ['', 'no zip', `PK\u0005\u0006${'ÿ'.repeat(18)}`].entries()) {
    writeFileSync(`${DIR}/broken${i}.jar`, content)
    assert.equal(readFromJar(`${DIR}/broken${i}.jar`, 'a.txt'), null)
  }
})

test('a plugin of the version asked for, else the newest there', () => {
  const folder = `${DIR}/versions`
  for (const version of ['3.9.0', '3.10.1', '3.2']) install(folder, version)
  ensureDir(`${folder}/org/acme/acme-maven-plugin/4.0`)
  const repository = createMavenRepositories()([`-Dmaven.repo.local=${folder}`])
  const prefix = (version: string) => repository.plugin('org.acme', 'acme-maven-plugin', version)?.prefix
  assert.deepEqual(['3.2', '', '${unknown}', '4.0'].map(prefix), ['v3.2', 'v3.10.1', 'v3.10.1', 'v3.10.1'], '4.0 was never downloaded whole')
  assert.equal(repository.plugin('org.acme', 'other-maven-plugin', '1'), null)
  assert.equal(repository.plugin('org.acme', '../acme/acme-maven-plugin', '3.2'), null, 'a name is no path')
})

test('what was read is kept until the file changes', () => {
  const folder = `${DIR}/changes`
  const repositoryFor = createMavenRepositories()
  const prefix = () => repositoryFor([`-Dmaven.repo.local=${folder}`]).plugin('org.acme', 'acme-maven-plugin', '1-SNAPSHOT')?.prefix
  assert.equal(prefix(), undefined)
  const jar = install(folder, '1-SNAPSHOT', description('before'))
  assert.equal(prefix(), 'before', 'downloaded meanwhile')
  install(folder, '1-SNAPSHOT', description('after'))
  utimesSync(jar, new Date(), new Date(Date.now() + 60_000))
  assert.equal(prefix(), 'after')
})

test('the repository is where the arguments say, else Maven’s settings, else in the home folder', () => {
  const home = `${DIR}/home/.m2`
  install(`${home}/repository`, '1', description('usual'))
  install(`${DIR}/named`, '1', description('named'))
  install(`${DIR}/given here`, '1', description('given'))
  const prefix = (...args: string[]) => createMavenRepositories()(args).plugin('org.acme', 'acme-maven-plugin', '1')?.prefix
  assert.equal(prefix(), 'usual')
  writeFileSync(`${home}/settings.xml`, '<settings><!-- <localRepository>/x</localRepository> --><localRepository>${env.ACME_REPO}/named</localRepository></settings>')
  assert.equal(prefix(), 'usual', 'a variable nobody set')
  process.env.ACME_REPO = DIR
  assert.equal(prefix(), 'named')
  assert.equal(prefix('-o', `-Dmaven.repo.local=${DIR}/given here`), 'given')
  install(`${DIR}/team`, '1', description('team'))
  writeFileSync(`${DIR}/team.xml`, `<settings><localRepository>${DIR}/team</localRepository></settings>`)
  assert.equal(prefix('-s', `${DIR}/team.xml`), 'team')
  assert.equal(prefix('--settings', `${DIR}/team.xml`, `-Dmaven.repo.local=${DIR}/given here`), 'given')
  assert.equal(prefix('-s', `${DIR}/none.xml`), 'usual')
})

test('poms of parents', () => {
  const dir = `${DIR}/poms/org/acme/acme-parent/2`
  ensureDir(dir)
  writeFileSync(`${dir}/acme-parent-2.pom`, '<project><artifactId>acme-parent</artifactId><modules><module>x</module></modules></project>')
  const repository = createMavenRepositories()([`-Dmaven.repo.local=${DIR}/poms`])
  assert.equal(repository.pom('org.acme', 'acme-parent', '2')?.artifactId, 'acme-parent')
  assert.equal(repository.pom('org.acme', 'acme-parent', '3'), null)
})

test('cleans up its folder', () => rmSync(DIR, { recursive: true, force: true }))
