import { assert, test } from 'orca/testing'
import { memoryFs } from '../fixtures/memory-fs'
import { declaredTasks, findGradleBuilds, parseIncludes, parseRootName, parseTasksOutput, pluginTasks } from './gradle'

test('reads include and includeFlat in Groovy and Kotlin forms, skipping comments and includeBuild', () => {
  assert.deepEqual(parseIncludes(`include 'a', ':b:c'\ninclude ":d"`), { include: ['a', 'b:c', 'd'], includeFlat: [] })
  assert.deepEqual(parseIncludes(`include("app")\ninclude(\n  ":libs:core",\n  ":libs:api"\n)`).include, ['app', 'libs:core', 'libs:api'])
  assert.deepEqual(parseIncludes(`includeFlat 'action'\nincludeFlat("batch", "kernel")`), { include: [], includeFlat: ['action', 'batch', 'kernel'] })
  assert.deepEqual(parseIncludes(`// include("old")\n/* includeFlat 'x' */\nincludeBuild("logic")`), { include: [], includeFlat: [] })
})

test('reads the root project name', () => {
  assert.equal(parseRootName(`rootProject.name = 'shop'`), 'shop')
  assert.equal(parseRootName(`rootProject.name = "shop-kt"`), 'shop-kt')
  assert.equal(parseRootName(`include 'a'`), null)
})

test('adds bootRun and run from plugins', () => {
  assert.deepEqual(pluginTasks(`plugins { id 'org.springframework.boot' version '3.4.0' }`), ['bootRun'])
  assert.deepEqual(pluginTasks(`plugins {\n  application\n}`), ['run'])
  assert.deepEqual(pluginTasks(`apply plugin: 'application'`), ['run'])
  assert.deepEqual(pluginTasks(`plugins { java }`), [])
  assert.deepEqual(pluginTasks(null), [])
})

test('finds tasks a script declares', () => {
  const script = `
    tasks.register('deployToStaging') { }
    tasks.register<Copy>("copyAssets") { }
    tasks.create('legacy')
    task seedDB(type: Exec) { }
    val slowTest by tasks.registering(Test::class)
    // tasks.register('commented')`
  assert.deepEqual(declaredTasks(script).sort(), ['copyAssets', 'deployToStaging', 'legacy', 'seedDB', 'slowTest'])
})

const TASKS_OUTPUT = `
------------------------------------------------------------
Tasks runnable from root project 'shop'
------------------------------------------------------------

Build tasks
-----------
app:assemble - Assembles the outputs of this project.
assemble - Assembles the outputs of this project.
lib:build - Assembles and tests this project.

Shop-build tasks
------------------------
app:deployToStaging

Help tasks
----------
tasks - Displays the tasks runnable from root project 'shop' (some of the displayed tasks may belong to subprojects).
dev:mail-server:dependencies - Displays all dependencies.

Rules
-----
Pattern: clean<TaskName>: Cleans the output files of a task.
`

test('parses tasks --all output per module, skipping headings and rules', () => {
  const tasks = parseTasksOutput(TASKS_OUTPUT.replace(/\n/g, '\r\n'))
  assert.deepEqual(Object.keys(tasks).sort(), ['', 'app', 'dev:mail-server', 'lib'])
  assert.deepEqual(tasks[''].map((t) => [t.name, t.group]), [['assemble', 'build'], ['tasks', 'help']])
  assert.deepEqual(tasks.app.map((t) => [t.name, t.group, t.description]), [
    ['assemble', 'build', 'Assembles the outputs of this project.'],
    ['deployToStaging', 'shop-build', '']
  ])
  assert.equal(tasks['dev:mail-server'][0].name, 'dependencies')
  assert.deepEqual(parseTasksOutput(''), {})
  assert.equal(parseTasksOutput('Build Setup tasks\n-----------------\nwrapper - Generates Gradle wrapper files.\n')[''][0].group, 'build setup', 'as the build names it')
})

const WORKSPACE = {
  '/ws/shop/settings.gradle': `rootProject.name = 'shop'\nincludeFlat 'app'\nincludeFlat 'lib'`,
  '/ws/shop/build.gradle': `subprojects { }`,
  '/ws/shop/gradle/deploy.gradle': `tasks.register('deployToStaging') { }`,
  '/ws/shop/gradlew': '',
  '/ws/app/build.gradle': `plugins { id 'org.springframework.boot' }`,
  '/ws/lib/build.gradle': '',
  '/ws/tools/settings.gradle.kts': `include("cli")`,
  '/ws/tools/cli/build.gradle.kts': `plugins { application }`,
  '/ws/stray/build.gradle': '',
  '/ws/stray/sub/build.gradle': ''
}

test('finds builds: includeFlat siblings are modules, not builds; lone build files are builds', () => {
  const builds = findGradleBuilds(memoryFs(WORKSPACE), '/ws', 2)
  assert.deepEqual(builds.map((b) => [b.id, b.name, b.relPath, b.wrapperDir]).sort(), [
    ['gradle:/ws/shop', 'shop', 'shop', '/ws/shop'],
    ['gradle:/ws/stray', 'stray', 'stray', null],
    ['gradle:/ws/tools', 'tools', 'tools', null]
  ])
  const shop = builds.find((b) => b.name === 'shop')!
  assert.deepEqual(shop.modules.map((m) => [m.path, m.name, m.dir, m.relPath]), [
    ['app', ':app', '/ws/app', 'app'],
    ['lib', ':lib', '/ws/lib', 'lib']
  ])
  // A build's own subfolders are never builds of their own.
  assert.ok(!builds.some((b) => b.dir === '/ws/stray/sub'))
  assert.ok(shop.watchFiles.includes('/ws/shop/gradle/deploy.gradle'))
  assert.ok(shop.watchFiles.includes('/ws/app/build.gradle'))
})

test('uses the nearest wrapper up to the workspace root', () => {
  const builds = findGradleBuilds(memoryFs({ ...WORKSPACE, '/ws/gradlew.bat': '' }), '/ws', 2)
  assert.deepEqual(builds.map((b) => b.wrapperDir).sort(), ['/ws', '/ws', '/ws/shop'])
})

test('lists tasks from the files: common ones, plugin ones and declared ones', () => {
  const [shop] = findGradleBuilds(memoryFs(WORKSPACE), '/ws', 2)
  assert.deepEqual(shop.tasks[''].map((t) => t.name), ['assemble', 'build', 'check', 'clean', 'deployToStaging', 'tasks', 'test'])
  assert.deepEqual(shop.tasks.app.map((t) => t.name), ['assemble', 'bootRun', 'build', 'check', 'clean', 'test'])
})

test('finds modules from the folders when settings computes its includes', () => {
  const fs = memoryFs({
    '/r/settings.gradle.kts': `file("modules").listFiles()!!.forEach { include(it.name) }`,
    '/r/modules/a/build.gradle.kts': '',
    '/r/buildSrc/build.gradle.kts': ''
  })
  assert.deepEqual(findGradleBuilds(fs, '/r', 2)[0].modules.map((m) => m.path), ['modules:a'])
})

test('what looks like a comment in a string is none, and a quote in a comment starts no string', () => {
  const script = `
    exclude '**/*.xml'
    tasks.register('seedDb') { url = "https://shop.example/x" }
    // don't: tasks.register('commented')
    /* it's off: tasks.register('blocked') */
    tasks.register('later') { include "**/*.java" }
    def text = '''
      // kept as text /*
    '''
    task run`
  assert.deepEqual(declaredTasks(script).sort(), ['later', 'run', 'seedDb'])
  assert.deepEqual(parseIncludes(`include 'a' // the "main" one\ninclude 'b' /* 'c' */`).include, ['a', 'b'])
})
