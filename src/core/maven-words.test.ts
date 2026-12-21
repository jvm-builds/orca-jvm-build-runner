import { assert, test } from 'orca/testing'
import type { MavenBuild, MavenModule } from './build'
import { isPhase, mavenLine, PHASES, placeWords } from './maven-words'

const module = (path: string, patch: Partial<MavenModule> = {}): MavenModule => ({ path, name: `shop-${path}`, dir: `/r/${path}`, relPath: path, pom: `/r/${path}/pom.xml`, below: [], profile: null, ...patch })
const goal = (name: string, ...paths: string[]) => [name, { task: { name, group: '', description: '' }, paths: new Set(paths) }] as const

/** app and core, libs with two modules in it, and e2e, which only its profile brings. */
const SHOP: MavenBuild = {
  tool: 'maven', id: 'maven:/r', dir: '/r', name: 'shop', relPath: '.', wrapperDir: '/r', tasks: {}, profiles: ['e2e'], missing: [], jvm: { kind: 'argLine', argLine: '' },
  modules: [module('app'), module('core'), module('e2e', { profile: 'e2e' }), module('libs', { below: ['libs/pricing', 'libs/stock'] }), module('libs/pricing'), module('libs/stock')],
  goals: new Map([goal('flyway:info', 'app'), goal('versions:set', '', 'app', 'core', 'libs'), goal('jmh:run', 'libs/pricing', 'libs/stock'), goal('cucumber:run', 'e2e')])
}
const place = (at: string, ...tasks: string[]) => placeWords(SHOP, at, tasks, true).join(' ')

test('a phase of one module builds the modules it needs along with it', () => {
  assert.equal(place('app', 'test'), '-pl app -am')
  assert.equal(place('app', 'clean', 'test'), '-pl app -am')
  assert.equal(placeWords(SHOP, 'app', ['test'], false).join(' '), '-pl app', 'unless the setting says no')
  assert.equal(place('app', 'clean'), '-pl app', 'cleaning one module leaves the others alone')
  assert.equal(place('', 'test'), '', 'the whole build')
  assert.equal(place('gone', 'deploy'), '-pl gone', 'a module that is no more does not stand for the whole build')
})

test('a goal only runs in the modules whose plugin has it', () => {
  assert.equal(place('app', 'flyway:info'), '-pl app')
  assert.equal(place('', 'flyway:info'), '-pl app')
  assert.equal(place('', 'jmh:run'), '-pl libs/pricing,libs/stock')
  assert.equal(place('', 'versions:set'), '', 'the root project has it, and every module with it')
  assert.equal(place('', 'dependency:tree'), '', 'of a plugin no pom names: Maven decides')
  assert.equal(place('app', 'package', 'flyway:info'), '-pl app')
})

test('a module that groups others stands for them too, and one of a profile needs it', () => {
  assert.equal(place('libs', 'test'), '-pl libs,libs/pricing,libs/stock -am')
  assert.equal(place('libs', 'jmh:run'), '-pl libs,libs/pricing,libs/stock')
  assert.equal(place('libs', 'versions:set'), '-pl libs', 'not where the goal is missing')
  assert.equal(place('e2e', 'verify'), '-Pe2e -pl e2e -am')
  assert.equal(place('', 'cucumber:run'), '-Pe2e -pl e2e')
})

test('a typed line says where each step runs, unless it does already', () => {
  const line = (text: string, at: string | null = null) => mavenLine(SHOP, text, at, true)
  assert.equal(line('mvn clean install -DskipTests && spring-boot:run', 'app'), '-pl app -am clean install -DskipTests && -pl app spring-boot:run')
  assert.equal(line('clean install && flyway:info'), 'clean install && -pl app flyway:info')
  for (const said of ['-pl core test', '--projects=core test', '-f core/pom.xml test', '-rf :shop-app test', '-N versions:set']) assert.equal(line(said, 'app'), said)
  assert.equal(line('-P dev test', 'app'), '-pl app -am -P dev test', 'the value of an option is no task')
})

test('one test: the modules built along with it have no test of that name, which is fine', () => {
  assert.equal(mavenLine(SHOP, 'test -Dtest=PriceTest#adds', 'app', true), '-pl app -am test -Dtest=PriceTest#adds -Dsurefire.failIfNoSpecifiedTests=false')
  assert.equal(mavenLine(SHOP, 'test -Dtest=PriceTest -DfailIfNoTests=false', 'app', true), '-pl app -am test -Dtest=PriceTest -DfailIfNoTests=false')
  assert.equal(mavenLine(SHOP, 'test -Dtest=PriceTest', 'app', false), '-pl app test -Dtest=PriceTest', 'a name that is in no module is still an error')
})

test('knows every phase of the three lifecycles', () => {
  assert.equal(PHASES.length, 30)
  assert.deepEqual(['clean', 'process-classes', 'site-deploy', 'build', 'Test'].map(isPhase), [true, true, true, false, false])
})
