import { assert, test } from 'orca/testing'
import { argQuote } from './build-command'
import { buildInfo, buildNodes, taskWords, type GradleBuild, type MavenBuild, type ModuleTasks } from './build'
import { MAIN_PHASES } from './maven-words'

const task = (name: string, group = '') => ({ name, group, description: '' })

const SHOP: GradleBuild = {
  tool: 'gradle', id: 'gradle:/ws/shop', dir: '/ws/shop', name: 'shop', relPath: 'shop', wrapperDir: '/ws/shop', watchFiles: [], tasks: {},
  modules: ['app', 'lib'].map((path) => ({ path, name: `:${path}`, dir: `/ws/${path}`, relPath: path }))
}
const LISTED: ModuleTasks = {
  '': [task('assemble', 'build'), task('tasks', 'help')],
  app: [task('assemble', 'build'), task('deployToStaging', 'shop-build')],
  lib: [task('build', 'build')],
  'dev:mail-server': [task('dependencies', 'help')]
}

test('a Gradle build: a build-wide node with every task name and where it is, then the modules', () => {
  const nodes = buildNodes(SHOP, LISTED, 'gradlew', { saved: [{ id: 'reset0001', name: 'Reset', line: ':app:seedDB && :app:deployToStaging' }] })
  assert.deepEqual(nodes.map((node) => [node.name, node.relPath, node.path, node.target.module]), [
    ['shop', 'shop', 'gradle:/ws/shop', ''],
    [':app', 'app', 'gradle:/ws/shop|:app', 'app'],
    // Gradle knows it, the settings file does not name it.
    [':dev:mail-server', 'dev/mail-server', 'gradle:/ws/shop|:dev:mail-server', 'dev:mail-server'],
    [':lib', 'lib', 'gradle:/ws/shop|:lib', 'lib']
  ])
  const [saved, ...wide] = nodes[0].scripts
  assert.deepEqual(wide.map((one) => [one.name, one.modules, one.module]), [
    ['assemble', 1, ':app'], ['build', 1, ':lib'], ['dependencies', 1, ':dev:mail-server'], ['deployToStaging', 1, ':app'], ['tasks', 0, undefined]
  ])
  assert.equal(wide.find((one) => one.name === 'deployToStaging')?.command, 'gradlew deployToStaging')
  assert.equal(nodes[1].scripts.find((one) => one.name === 'deployToStaging')?.command, 'gradlew :app:deployToStaging')
  assert.deepEqual([saved.name, saved.saved?.name, saved.command], ['@reset0001', 'Reset', 'gradlew :app:seedDB && gradlew :app:deployToStaging'])
})

test('rows from the build files do not say which modules have a task: nobody knows yet', () => {
  const wide = buildNodes(SHOP, LISTED, 'gradlew', { counted: false })[0].scripts
  assert.deepEqual(wide.map((one) => one.modules), wide.map(() => undefined))
})

const INFO = task('flyway:info')
const JAVA: MavenBuild = {
  tool: 'maven', id: 'maven:/ws/shop', dir: '/ws/shop', name: 'shop', relPath: 'shop', wrapperDir: null, profiles: [], missing: ['exec-maven-plugin'], jvm: { kind: 'argLine', argLine: '' },
  modules: ['app', 'core'].map((path) => ({ path, name: `shop-${path}`, dir: `/ws/shop/${path}`, relPath: `shop/${path}`, pom: `/ws/shop/${path}/pom.xml`, below: [], profile: null })),
  tasks: { '': [...MAIN_PHASES], app: [...MAIN_PHASES, INFO], core: [...MAIN_PHASES] },
  goals: new Map([['flyway:info', { task: INFO, paths: new Set(['app']) }]])
}

test('a Maven build: the phases in the order they run, then the goals; modules go by their name', () => {
  const [wide, app] = buildNodes(JAVA, JAVA.tasks, 'mvn')
  assert.deepEqual(wide.scripts.map((one) => one.name), ['clean', 'validate', 'compile', 'test', 'package', 'verify', 'install', 'site', 'deploy', 'flyway:info'])
  assert.deepEqual(wide.scripts.slice(-1).map((one) => [one.command, one.modules, one.module]), [['mvn -pl app flyway:info', 1, 'shop-app']])
  assert.equal(wide.scripts[0].modules, undefined, 'every module has the phases: rows need not say so')
  assert.deepEqual([app.name, app.path, app.target], ['shop-app', 'maven:/ws/shop|:app', { buildId: 'maven:/ws/shop', module: 'app' }])
  assert.deepEqual(app.scripts.filter((one) => ['test', 'flyway:info'].includes(one.name)).map((one) => one.command), ['mvn -pl app -am test', 'mvn -pl app flyway:info'])
  assert.equal(buildNodes(JAVA, JAVA.tasks, 'mvn', { alsoMake: false })[1].scripts[3].command, 'mvn -pl app test')
})

test('the summary of a build names the plugins that are missing', () => {
  const state = { tasks: 'files' as const, stale: false, error: null, listedAt: null, auto: 'on' as const, due: true }
  assert.deepEqual(buildInfo(JAVA, state), { id: JAVA.id, tool: 'maven', name: 'shop', relPath: 'shop', wrapperDir: null, moduleCount: 2, missing: ['exec-maven-plugin'], ...state })
  assert.deepEqual(buildInfo(SHOP, state).missing, [])
})

test('a module name from a build file cannot add commands to the line', () => {
  const line = (build: GradleBuild | MavenBuild, module: string, name: string, shell: 'posix' | 'powershell') => taskWords(build, module, name, true).map(argQuote(shell)).join(' ')
  assert.equal(line(SHOP, 'app', 'test', 'posix'), ':app:test')
  assert.equal(line(SHOP, '', 'test', 'posix'), 'test')
  assert.equal(line(SHOP, 'a; rm -rf ~', 'build', 'posix'), "':a; rm -rf ~:build'")
  assert.equal(line(SHOP, "a'; del x", 'build', 'powershell'), "':a''; del x:build'")
  const odd = { ...JAVA, modules: [{ ...JAVA.modules[0], path: 'a; calc' }] }
  assert.equal(line(odd, 'a; calc', 'test', 'posix'), "-pl 'a; calc' -am test")
})
