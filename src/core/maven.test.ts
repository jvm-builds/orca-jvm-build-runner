import { assert, test } from 'orca/testing'
import { memoryFs } from '../fixtures/memory-fs'
import type { MavenBuild } from './build'
import { findMavenBuilds, readPlugin, readPom, type PluginGoals, type Repository } from './maven'
import { MAIN_PHASES } from './maven-words'

const modules = (...paths: string[]) => `<modules>${paths.map((path) => `<module>${path}</module>`).join('')}</modules>`
const plugin = (artifactId: string, more = '') => `<plugin><artifactId>${artifactId}</artifactId>${more}</plugin>`
const plugins = (...all: string[]) => `<build><plugins>${all.join('')}</plugins></build>`
const pom = (artifactId: string, more = '') => `<project><groupId>shop</groupId><artifactId>${artifactId}</artifactId><version>1</version>${more}</project>`
/** A pom whose parent is in the folder above, unless `at` says otherwise. */
const child = (artifactId: string, parent: string, more = '', at = '') =>
  `<project><parent><groupId>shop</groupId><artifactId>${parent}</artifactId><version>1</version>${at}</parent><artifactId>${artifactId}</artifactId>${more}</project>`

const goals = (prefix: string, ...all: (string | [name: string, phase: string])[]): PluginGoals => ({
  prefix, goals: all.map((one) => (typeof one === 'string' ? { name: one, description: '', phase: '' } : { name: one[0], description: '', phase: one[1] }))
})

/** What Maven downloaded: plugins by artifactId, whatever version is asked for, and poms by "groupId:artifactId:version". */
const repository = (known: Record<string, PluginGoals> = {}, poms: Record<string, string> = {}): Repository & { asked: string[] } => {
  const asked: string[] = []
  return {
    asked,
    pom: (...names) => readPom(poms[names.join(':')] ?? ''),
    plugin: (...names) => (asked.push(names.join(':')), known[names[1]] ?? null)
  }
}

const find = (files: Record<string, string>, from: Repository = repository(), depth = 2): MavenBuild[] => findMavenBuilds(memoryFs(files), from, '/ws', depth)
const goalsIn = (build: MavenBuild, module: string): string[] => build.tasks[module].slice(MAIN_PHASES.length).map((task) => task.name)

test('a pom that no other one lists is a build; the others are its modules, however deep', () => {
  const builds = find({
    '/ws/shop/pom.xml': pom('shop', modules('app', 'libs', 'gone')),
    '/ws/shop/mvnw': '',
    '/ws/shop/app/pom.xml': child('shop-app', 'shop'),
    '/ws/shop/libs/pom.xml': child('shop-libs', 'shop', modules('pricing')),
    '/ws/shop/libs/pricing/pom.xml': child('shop-pricing', 'shop-libs'),
    '/ws/shop/app/src/main/resources/archetype/pom.xml': pom('template'),
    '/ws/tool/pom.xml': '<project/>',
    '/ws/notes/pom.xml': 'not a pom'
  })
  assert.deepEqual(builds.map((build) => [build.id, build.name, build.relPath, build.wrapperDir]), [
    ['maven:/ws/shop', 'shop', 'shop', '/ws/shop'],
    ['maven:/ws/tool', 'tool', 'tool', null]
  ])
  assert.deepEqual(builds[0].modules.map((one) => [one.path, one.name, one.dir, one.relPath, one.below]), [
    ['app', 'shop-app', '/ws/shop/app', 'shop/app', []],
    ['libs', 'shop-libs', '/ws/shop/libs', 'shop/libs', ['libs/pricing']],
    ['libs/pricing', 'shop-pricing', '/ws/shop/libs/pricing', 'shop/libs/pricing', []]
  ])
})

test('modules can lie next to the build, or be named by their pom file', () => {
  const [build, ...others] = find({
    '/ws/all/pom.xml': pom('all', modules('../core', 'web/pom-web.xml')),
    '/ws/core/pom.xml': child('core', 'all', '', '<relativePath>../all</relativePath>'),
    '/ws/all/web/pom-web.xml': child('web', 'all', modules('ui'), '<relativePath>../pom.xml</relativePath>'),
    '/ws/all/web/ui/pom.xml': child('ui', 'web')
  })
  assert.deepEqual(others, [])
  assert.deepEqual(build.modules.map((one) => [one.path, one.name, one.relPath]), [['../core', 'core', 'core'], ['web/pom-web.xml', 'web', 'all/web'], ['web/ui', 'ui', 'all/web/ui']])
  assert.deepEqual(build.modules[1].below, ['web/ui'])
})

test('profiles: those that are on by themselves belong to the build, the modules of others name theirs', () => {
  const profile = (id: string, activation: string, more: string) => `<profile><id>${id}</id><activation>${activation}</activation>${more}</profile>`
  const [build] = find(
    {
      '/ws/pom.xml': pom('shop', `${modules('app')}<profiles>
        ${profile('dev', '<activeByDefault>true</activeByDefault>', modules('tools'))}
        ${profile('full', '<property><name>!quick</name></property>', plugins(plugin('jib-maven-plugin')))}
        ${profile('e2e', '<jdk>99</jdk>', modules('e2e', 'app') + plugins(plugin('exec-maven-plugin')))}
      </profiles>`),
      '/ws/app/pom.xml': child('app', 'shop'),
      '/ws/tools/pom.xml': child('tools', 'shop'),
      '/ws/e2e/pom.xml': child('e2e', 'shop', modules('browser')),
      '/ws/e2e/browser/pom.xml': child('browser', 'e2e', '<profiles><profile><id>headless</id></profile></profiles>')
    },
    repository({ 'jib-maven-plugin': goals('jib', 'build'), 'exec-maven-plugin': goals('exec', 'java') })
  )
  assert.deepEqual(build.modules.map((one) => [one.path, one.profile]), [['app', null], ['e2e', 'e2e'], ['e2e/browser', 'e2e'], ['tools', null]])
  assert.deepEqual(build.profiles, ['dev', 'e2e', 'full', 'headless'])
  assert.deepEqual(goalsIn(build, 'app'), ['jib:build'])
})

test('Maven 4: subprojects, and a parent without a name', () => {
  const [build] = find({
    '/ws/pom.xml': '<project><groupId>shop</groupId><artifactId>shop</artifactId><subprojects><subproject>app</subproject></subprojects></project>',
    '/ws/app/pom.xml': `<project><parent/><artifactId>app</artifactId></project>`
  }, repository())
  assert.deepEqual(build.modules.map((one) => one.name), ['app'])
})

test('a module has the goals of its plugins: its own, those it inherits, and those of a parent Maven downloaded', () => {
  const from = repository(
    { 'flyway-maven-plugin': goals('flyway', 'migrate', 'info'), 'versions-maven-plugin': goals('versions', 'set'), 'spring-boot-maven-plugin': goals('spring-boot', 'run'), 'jib-maven-plugin': goals('jib', 'build') },
    { 'org.spring:boot-parent:4': `<project><groupId>org.spring</groupId><artifactId>boot-parent</artifactId><version>4</version><properties><flyway.version>11</flyway.version></properties>
        <build><pluginManagement><plugins>${plugin('flyway-maven-plugin', '<groupId>org.flywaydb</groupId><version>${flyway.version}</version>')}</plugins></pluginManagement></build></project>` }
  )
  const [build] = find(
    {
      '/ws/pom.xml': `<project><parent><groupId>org.spring</groupId><artifactId>boot-parent</artifactId><version>4</version><relativePath/></parent><groupId>shop</groupId><artifactId>shop</artifactId>
        ${modules('app', 'lib')}${plugins(plugin('versions-maven-plugin'), plugin('jib-maven-plugin', '<inherited>false</inherited>'))}</project>`,
      '/ws/app/pom.xml': child('app', 'shop', `<properties><boot>4.2.0</boot></properties>${plugins(plugin('flyway-maven-plugin', '<groupId>org.flywaydb</groupId>'), plugin('spring-boot-maven-plugin', '<version>${boot}</version>'))}`),
      '/ws/lib/pom.xml': child('lib', 'shop')
    },
    from
  )
  assert.deepEqual([goalsIn(build, ''), goalsIn(build, 'app'), goalsIn(build, 'lib')], [['jib:build', 'versions:set'], ['flyway:info', 'flyway:migrate', 'spring-boot:run', 'versions:set'], ['versions:set']])
  assert.deepEqual([...(build.goals.get('versions:set')?.paths ?? [])], ['', 'app', 'lib'])
  assert.ok(from.asked.includes('org.flywaydb:flyway-maven-plugin:11'), 'the version the parent manages, from its property')
  assert.ok(from.asked.includes('org.apache.maven.plugins:spring-boot-maven-plugin:4.2.0'))
  assert.deepEqual(build.missing, [])
})

test('another project where the parent is expected is none: the one Maven downloaded is', () => {
  const from = repository({ 'versions-maven-plugin': goals('versions', 'set') }, { 'shop:base:1': pom('base', plugins(plugin('versions-maven-plugin'))) })
  const builds = find({ '/ws/pom.xml': pom('other'), '/ws/app/pom.xml': child('app', 'base') }, from)
  assert.deepEqual(builds.map((build) => [build.name, goalsIn(build, '')]), [['other', []], ['app', ['versions:set']]])
})

test('an execution that no phase runs is there for the command line', () => {
  const execution = (id: string, goal: string, phase = '') => `<execution><id>${id}</id>${phase}<goals><goal>${goal}</goal></goals></execution>`
  const exec = plugin('exec-maven-plugin', `<executions>
    ${execution('seed', 'java')}${execution('off', 'java', '<phase/>')}${execution('never', 'exec', '<phase>none</phase>')}${execution('hash', 'exec', '<phase>package</phase>')}</executions>`)
  const boot = plugin('spring-boot-maven-plugin', `<executions>${execution('jar', 'repackage')}</executions>`)
  const from = repository({ 'exec-maven-plugin': goals('exec', 'exec', 'java'), 'spring-boot-maven-plugin': goals('spring-boot', ['repackage', 'package']) })
  const [build] = find({ '/ws/pom.xml': pom('shop', plugins(exec, boot)) }, from)
  assert.deepEqual(goalsIn(build, ''), ['exec:exec', 'exec:exec@never', 'exec:java', 'exec:java@off', 'exec:java@seed', 'spring-boot:repackage'])
})

test('plugins Maven has not downloaded are named; the goal that starts an app is known anyway', () => {
  const [build] = find({ '/ws/pom.xml': pom('shop', plugins(plugin('spring-boot-maven-plugin'), plugin('exec-maven-plugin'))) })
  assert.deepEqual(build.missing, ['exec-maven-plugin', 'spring-boot-maven-plugin'])
  assert.deepEqual(goalsIn(build, ''), ['spring-boot:run'])
})

test('poms that name each other as parent, themselves as module, and properties in circles come to an end', () => {
  const [build] = find({
    '/ws/pom.xml': child('a', 'b', modules('.', 'b', 'b/../b'), '<relativePath>b</relativePath>'),
    '/ws/b/pom.xml': child('b', 'a', `<properties><x>\${y}</x><y>\${x}</y></properties>${plugins(plugin('exec-maven-plugin', '<version>${x}</version>'))}`)
  })
  assert.deepEqual([build.name, build.modules.map((one) => one.name), build.missing], ['a', ['b'], ['exec-maven-plugin']])
})

test('reads what a plugin says of itself: the first sentence of each goal, and no help', () => {
  const mojo = (goal: string, description: string, phase = '') => `<mojo><goal>${goal}</goal><description>${description}</description>${phase}</mojo>`
  const text = `<plugin><name>x</name><goalPrefix>flyway</goalPrefix><mojos>
    ${mojo('migrate', '&lt;p&gt;Migrates the schema to\n the {@code latest} version. More about it.&lt;/p&gt;', '<phase>pre-integration-test</phase>')}${mojo('info', 'Prints the details')}${mojo('help', 'Help.')}</mojos></plugin>`
  assert.deepEqual(readPlugin(text), {
    prefix: 'flyway',
    goals: [{ name: 'migrate', description: 'Migrates the schema to the latest version.', phase: 'pre-integration-test' }, { name: 'info', description: 'Prints the details', phase: '' }]
  })
  assert.deepEqual([readPlugin('<plugin/>'), readPlugin('')], [null, null])
})

test('JVM options: through -DargLine with what the poms give it, else JAVA_TOOL_OPTIONS, and why', () => {
  const jvmOf = (files: Record<string, string>, from?: Repository) => find(files, from)[0].jvm
  const config = (more: string) => `<configuration>${more}</configuration>`
  assert.deepEqual(jvmOf({ '/ws/shop/pom.xml': pom('shop') }), { kind: 'argLine', argLine: '' })
  // A property of a parent, filled in; @{...} is Surefire's own, at run time.
  assert.deepEqual(
    jvmOf({
      '/ws/shop/pom.xml': pom('shop', `${modules('app')}<properties><agent>-javaagent:x.jar</agent><argLine>@{jacoco} \${agent}</argLine></properties>`),
      '/ws/shop/app/pom.xml': child('shop-app', 'shop', plugins(plugin('maven-surefire-plugin', config('<argLine>${argLine} -Xss4m</argLine>'))))
    }),
    { kind: 'argLine', argLine: '@{jacoco} -javaagent:x.jar' }
  )
  assert.deepEqual(jvmOf({ '/ws/shop/pom.xml': pom('shop', plugins(plugin('maven-surefire-plugin', config('<argLine>-Xss4m</argLine>')))) }), {
    kind: 'tool-options', why: 'maven-surefire-plugin sets its own argLine in a pom'
  })
  // Surefire fills @{argLine} from the pom's property: -DargLine would be lost.
  assert.equal(jvmOf({ '/ws/shop/pom.xml': pom('shop', plugins(plugin('maven-surefire-plugin', config('<argLine>@{argLine} -Xss4m</argLine>')))) }).kind, 'tool-options')
  // What manages Surefire counts, as Maven runs the tests without a word in the pom.
  assert.equal(jvmOf({ '/ws/shop/pom.xml': pom('shop', '<build><pluginManagement><plugins><plugin><artifactId>maven-failsafe-plugin</artifactId><configuration><argLine>-Xss4m</argLine></configuration></plugin></plugins></pluginManagement></build>') }).kind, 'tool-options')
  assert.deepEqual(jvmOf({ '/ws/shop/pom.xml': pom('shop', plugins(plugin('spring-boot-maven-plugin', config('<jvmArguments>-Xmx2g</jvmArguments>')))) }), {
    kind: 'tool-options', why: 'spring-boot-maven-plugin sets its own jvmArguments in a pom'
  })
  assert.equal(jvmOf({ '/ws/shop/pom.xml': pom('shop', plugins(plugin('spring-boot-maven-plugin', config('<jvmArguments>${spring-boot.run.jvmArguments} -Xmx2g</jvmArguments>')))) }).kind, 'argLine')
  assert.deepEqual(jvmOf({ '/ws/shop/pom.xml': pom('shop', plugins(plugin('jacoco-maven-plugin'))) }), { kind: 'tool-options', why: 'JaCoCo puts its agent in argLine' })
  assert.equal(jvmOf({ '/ws/shop/pom.xml': pom('shop', plugins(plugin('jacoco-maven-plugin', config('<propertyName>jacoco</propertyName>')))) }).kind, 'argLine')
  assert.deepEqual(jvmOf({ '/ws/shop/pom.xml': pom('shop', '<properties><argLine>${unknown}</argLine></properties>') }), { kind: 'tool-options', why: 'argLine is set during the build' })
  assert.deepEqual(
    jvmOf({
      '/ws/shop/pom.xml': pom('shop', modules('app')),
      '/ws/shop/app/pom.xml': child('shop-app', 'shop', '<properties><argLine>-Xss4m</argLine></properties>')
    }),
    { kind: 'tool-options', why: 'its modules have argLines of their own' }
  )
})
