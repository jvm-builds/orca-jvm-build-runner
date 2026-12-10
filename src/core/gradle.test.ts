import { assert, test } from 'orca/testing'
import { argQuote } from './package-manager'
import {
  buildNodes,
  declaredTasks,
  findGradleBuilds,
  gradleArgs,
  parseIncludes,
  parseRootName,
  parseTasksOutput,
  pluginTasks,
  type GradleBuildDef
} from './gradle'
import type { FsPort } from './scanner'

/** An in-memory file tree: path -> file text. Folders are implied by the paths. */
const memoryFs = (files: Record<string, string>): FsPort => {
  const children = (path: string, dirs: boolean): string[] => {
    const prefix = `${path}/`
    const names = Object.keys(files)
      .filter((file) => file.startsWith(prefix) && file.slice(prefix.length).includes('/') === dirs)
      .map((file) => file.slice(prefix.length).split('/')[0])
    return [...new Set(names)]
  }
  return { readText: (path) => files[path] ?? null, listDirs: (path) => children(path, true), listFiles: (path) => children(path, false) }
}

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

test('prefixes every task of a row with the module path, but not options', () => {
  assert.equal(gradleArgs('', 'clean build'), 'clean build')
  assert.equal(gradleArgs(':app:', 'clean build -x test'), ':app:clean :app:build -x test')
  assert.equal(gradleArgs(':app:', ':test'), ':app:test')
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
  assert.deepEqual(builds.map((b) => [b.name, b.relPath, b.wrapperDir]), [
    ['shop', 'shop', '/ws/shop'],
    ['stray', 'stray', null],
    ['tools', 'tools', null]
  ])
  const shop = builds[0]
  assert.deepEqual(shop.modules.map((m) => [m.path, m.dir, m.relPath]), [
    ['app', '/ws/app', 'app'],
    ['lib', '/ws/lib', 'lib']
  ])
  // A build's own subfolders are never builds of their own.
  assert.ok(!builds.some((b) => b.dir === '/ws/stray/sub'))
  assert.ok(shop.watchFiles.includes('/ws/shop/gradle/deploy.gradle'))
  assert.ok(shop.watchFiles.includes('/ws/app/build.gradle'))
})

test('uses the nearest wrapper up to the workspace root', () => {
  const builds = findGradleBuilds(memoryFs({ ...WORKSPACE, '/ws/gradlew.bat': '' }), '/ws', 2)
  assert.deepEqual(builds.map((b) => b.wrapperDir), ['/ws/shop', '/ws', '/ws'])
})

test('lists tasks from the files: common ones, plugin ones and declared ones', () => {
  const [shop] = findGradleBuilds(memoryFs(WORKSPACE), '/ws', 2)
  assert.deepEqual(shop.fileTasks[''].map((t) => t.name), ['assemble', 'build', 'check', 'clean', 'deployToStaging', 'tasks', 'test'])
  assert.deepEqual(shop.fileTasks.app.map((t) => t.name), ['assemble', 'bootRun', 'build', 'check', 'clean', 'test'])
})

test('finds modules from the folders when settings computes its includes', () => {
  const fs = memoryFs({
    '/r/settings.gradle.kts': `file("modules").listFiles()!!.forEach { include(it.name) }`,
    '/r/modules/a/build.gradle.kts': '',
    '/r/buildSrc/build.gradle.kts': ''
  })
  assert.deepEqual(findGradleBuilds(fs, '/r', 2)[0].modules.map((m) => m.path), ['modules:a'])
})

test('builds the nodes: a build-wide node with every task name and its module count, then modules', () => {
  const [shop] = findGradleBuilds(memoryFs(WORKSPACE), '/ws', 2) as [GradleBuildDef]
  const tasks = parseTasksOutput(TASKS_OUTPUT)
  const nodes = buildNodes(shop, tasks, 'gradlew', [{ id: 'reset0001', name: 'Reset', line: ':app:seedDB && :app:deployToStaging' }])
  assert.deepEqual(nodes.map((n) => [n.name, n.relPath, n.gradle?.taskPrefix]), [
    ['shop', 'shop', ''],
    [':app', 'app', ':app:'],
    [':dev:mail-server', 'dev/mail-server', ':dev:mail-server:'],
    [':lib', 'lib', ':lib:']
  ])
  const [saved, ...wide] = nodes[0].scripts
  assert.deepEqual(wide.map((s) => [s.name, s.modules]), [['assemble', 1], ['build', 1], ['dependencies', 1], ['deployToStaging', 1], ['tasks', 0]])
  assert.equal(wide.find((s) => s.name === 'deployToStaging')?.command, 'gradlew deployToStaging')
  assert.equal(nodes[1].scripts.find((s) => s.name === 'deployToStaging')?.command, 'gradlew :app:deployToStaging')
  assert.deepEqual([saved.name, saved.saved?.name, saved.command], ['@reset0001', 'Reset', 'gradlew :app:seedDB && gradlew :app:deployToStaging'])
})

test('rows from the build files carry no module count', () => {
  const [shop] = findGradleBuilds(memoryFs(WORKSPACE), '/ws', 2) as [GradleBuildDef]
  const wide = buildNodes(shop, shop.fileTasks, 'gradlew', [], false)[0].scripts
  assert.equal(wide.find((s) => s.name === 'deployToStaging')?.modules, undefined)
})

test('a module name from a settings file cannot add commands to the line', () => {
  assert.equal(gradleArgs(':app:', 'clean build -x test', argQuote('posix')), ':app:clean :app:build -x test')
  assert.equal(gradleArgs(':a; rm -rf ~:', 'build', argQuote('posix')), "':a; rm -rf ~:build'")
  assert.equal(gradleArgs(":a'; del x:", 'build', argQuote('powershell')), "':a''; del x:build'")
  assert.equal(gradleArgs('', 'build && calc', argQuote('posix')), "build '&&' calc")
})
