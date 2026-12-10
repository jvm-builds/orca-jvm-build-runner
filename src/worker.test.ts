// Runs src/worker.ts's activate(orca) over a mock host.
import { createHash } from 'node:crypto'
import { rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import type { JsonValue } from 'orca'
import { ensureDir } from './services/cache-dir'
import * as main from './worker'

/** The plugin's cache folder, for these tests only. */
const CACHE = `${tmpdir().replace(/\\/g, '/')}/orca-script-runner-test-${Date.now().toString(36)}`
process.env.ORCA_SCRIPT_RUNNER_DIR = CACHE
/** Where Gradle's logs are looked for: never the real ones. */
process.env.GRADLE_USER_HOME = `${CACHE}/gradle-home`

/** A fixture folder as a file path; drops the leading slash of '/C:/...' on Windows. */
const fixture = (name: string): string =>
  decodeURIComponent(new URL(`./fixtures/${name}`, import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1')
const ROOT = fixture('monorepo')
const GRADLE_ROOT = fixture('gradle')

/** The plugin, with a fake in place of the command that opens its panel in the real Orca. */
const pluginWith = (openPanel: () => Promise<void>) => ({ default: main.activateWith(openPanel), deactivate: main.deactivate })
const plugin = pluginWith(async () => undefined)

const workspaceHost = (hostId: string, storage: Record<string, JsonValue> = {}, path = ROOT, settings = {}) =>
  mockHost({
    storage,
    settings,
    results: {
      'workspace.readContext': { workspaceId: 'ws-1', branch: 'main', displayName: 'monorepo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'ws-1', kind: 'worktree', name: 'monorepo', path, branch: 'main', hostId }], truncated: false },
      'terminal.create': { terminalId: 'term-9' },
      'terminal.list': { terminals: [{ id: 'term-9' }], truncated: false },
      'terminal.focus': { focused: true },
      'terminal.close': { closed: true },
      'notifications.show': { delivered: true },
      'statusBar.update': { ok: true }
    }
  })

type Host = ReturnType<typeof workspaceHost>

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const commands = (host: Host) => (host.callsOf('terminal.create') as { command: string }[]).map((call) => call.command)
/** The commands without what saves their exit code. */
const plainCommands = (host: Host) => commands(host).map((command) => command.replace(/^\( trap .*? HUP; (.*) \)$/, '$1').replace(/^& \{ .*?LASTEXITCODE = 0; (.*?); \$code = .*$/, '$1'))
/** Ends the nth started command the way a shell does: writes its exit code to the file it names. */
const endRun = (host: Host, exitCode: number, nth = -1) => {
  const file = /[\w:/.-]+\/runs\/[a-z0-9]+/.exec(commands(host).at(nth) ?? '')![0]
  writeFileSync(file, `${exitCode}\n`)
}
const notices = (host: Host) => (host.callsOf('notifications.show') as { title: string }[]).map((call) => call.title)

const statuses = (host: Host) => (host.callsOf('statusBar.update') as { visible: boolean; text?: string; tone?: string; icon?: string }[]).map((call) => (call.visible ? `${call.tone} ${call.text || call.icon}` : 'hidden'))

const RUN = { id: 'run00001', key: '/repo/web::dev', projectPath: '/repo/web', projectName: 'web', script: 'dev', tool: 'pnpm', terminalId: 'term-9', workspaceId: 'ws-1', command: 'cd /repo/web && pnpm run dev', startedAt: 1 }
const INPUT = { workspaceId: 'ws-1', projectPath: '/repo/web', projectName: 'web', packageManager: 'pnpm' as const, script: 'build' }

test('scans the focused local workspace', async () => {
  const worker = await mountWorker(plugin, { host: workspaceHost('local') })
  const result = await worker.request('scripts.scan', {})
  assert.equal(result.notice, null)
  assert.deepEqual(result.projects.map((p) => [p.relPath, p.packageManager]), [['.', 'pnpm'], ['api', 'bun'], ['apps/web', 'pnpm']])
  assert.deepEqual(worker.refusals, [])
})

test('a search answers from the last scan, unless it was of another workspace', async () => {
  const host = workspaceHost('local', {}, GRADLE_ROOT)
  const worker = await mountWorker(plugin, { host })
  await worker.request('scripts.scan', {})
  const asked = host.callsOf('workspace.list').length
  const found = await worker.request('scripts.scan', { query: 'clean', sameScanOf: 'ws-1' })
  assert.deepEqual(found.projects.find((project) => project.name === ':app')?.scripts.map((script) => script.name), ['clean'])
  assert.equal(host.callsOf('workspace.list').length, asked)
  await worker.request('scripts.scan', { query: 'clean', sameScanOf: 'ws-2' })
  assert.equal(host.callsOf('workspace.list').length, asked + 1)
})

test('refuses to scan remote workspaces', async () => {
  const worker = await mountWorker(plugin, { host: workspaceHost('ssh:box') })
  const result = await worker.request('scripts.scan', {})
  assert.match(result.notice ?? '', /not supported/)
  assert.deepEqual(result.projects, [])
})

test('runs a script in a new terminal, then focuses it instead of running twice', async () => {
  const host = workspaceHost('local')
  const worker = await mountWorker(plugin, { host })
  const input = { ...INPUT, script: 'dev' }
  const state = await worker.request('script.run', input)
  assert.deepEqual((host.callsOf('terminal.create') as { title: string }[]).map((call) => call.title), ['dev · web'])
  assert.deepEqual(plainCommands(host), ['cd /repo/web && pnpm run dev'])
  assert.equal(state.runs[0].command, 'cd /repo/web && pnpm run dev')
  assert.deepEqual(state.runs.map((r) => r.terminalId), ['term-9'])
  assert.deepEqual(host.data().storage.usage, [{ key: '/repo/web::dev', count: 1, lastRunAt: state.runs[0].startedAt }])

  await worker.request('script.run', input)
  assert.equal(host.callsOf('terminal.create').length, 1)
  assert.equal(host.callsOf('terminal.focus').length, 2)
  assert.equal(worker.posts.at(-1)?.event, 'runner.changed')
})

test('stop closes the terminal and drops the run', async () => {
  const host = workspaceHost('local', { runs: [RUN] })
  const worker = await mountWorker(plugin, { host })
  const state = await worker.request('script.stop', { key: RUN.key })
  assert.deepEqual(host.callsOf('terminal.close'), [{ terminalId: 'term-9' }])
  assert.deepEqual(state.runs, [])
})

test('a terminal Orca refuses to close: its script stays listed, and is not started twice', async () => {
  const host = workspaceHost('local', { runs: [RUN] })
  host.respond('terminal.close', () => {
    throw hostError('action_failed')
  })
  const worker = await mountWorker(plugin, { host })
  await assert.rejects(worker.request('script.stop', { key: RUN.key }), /did not let the plugin close/)
  await assert.rejects(worker.request('script.restart', { key: RUN.key }), /did not let the plugin close/)
  assert.deepEqual((await worker.request('runner.state')).runs.map((run) => run.key), [RUN.key])
  assert.equal(host.callsOf('terminal.create').length, 0)
  // Refused because it is gone: there is nothing left to stop.
  host.respond('terminal.list', () => ({ terminals: [], truncated: false }))
  assert.deepEqual((await worker.request('script.stop', { key: RUN.key })).runs, [])
})

test('forgets runs whose terminal was closed by hand', async () => {
  const host = workspaceHost('local', { runs: [{ ...RUN, terminalId: 'term-old' }] })
  const worker = await mountWorker(plugin, { host })
  assert.deepEqual((await worker.request('runner.state')).runs, [])
  assert.deepEqual(host.data().storage.runs, [])
})

test('pins and clears usage', async () => {
  const worker = await mountWorker(plugin, { host: workspaceHost('local') })
  assert.deepEqual((await worker.request('script.pin', { key: 'k', pinned: true })).pins, ['k'])
  assert.deepEqual((await worker.request('script.pin', { key: 'k', pinned: false })).pins, [])
})

/** Two worktrees of one project, on the same fixture folders as two copies of it would be. */
const twoWorktrees = (storage: Record<string, JsonValue> = {}, settings = {}) => {
  const host = workspaceHost('local', storage, `${GRADLE_ROOT}/shop`, settings)
  host.respond('workspace.list', () => ({
    workspaces: [
      { id: 'ws-1', kind: 'worktree', name: 'fix', project: 'shop', projectId: 'git:shop', path: `${GRADLE_ROOT}/shop`.replace(/\//g, '\\'), branch: 'fix', hostId: 'local' },
      { id: 'ws-2', kind: 'worktree', name: 'master', project: 'shop', projectId: 'git:shop', path: `${GRADLE_ROOT}/tools`, branch: 'master', hostId: 'local' },
      { id: 'ws-3', kind: 'worktree', name: 'api', project: 'api', projectId: 'git:api', path: ROOT, branch: 'main', hostId: 'local' }
    ],
    truncated: false
  }))
  return host
}

test('pins and counts are shared by the worktrees of a project, those of older versions included', async () => {
  const old = (root: string, count: number) => ({ key: `gradle:${root}::build`, projectPath: `gradle:${root}`, projectName: 'shop', script: 'build', count, lastRunAt: count })
  const [fix, master] = [`${GRADLE_ROOT}/shop`, `${GRADLE_ROOT}/tools`]
  const host = twoWorktrees({ pins: [`gradle:${fix}::deploy`, `gradle:${master}::deploy`], usage: [old(fix, 2), old(master, 3)] })
  const worker = await mountWorker(plugin, { host })
  const state = await worker.request('runner.state')
  assert.deepEqual(state.sections.map(({ name, hint, rows }) => [name, hint, rows.map((row) => [row.script, row.pinned, row.count])]), [
    ['monorepo', 'you are here', [['deploy', true, 0], ['build', false, 5]]],
    ['master', '', [['deploy', true, 0], ['build', false, 5]]]
  ])
  assert.deepEqual(state.pins, [`gradle:${fix}::deploy`, `gradle:${master}::deploy`], 'the All tab of either marks it')
  assert.deepEqual(host.data().storage.pins, ['gradle:{git:shop}::deploy'])

  // Unpinned in one worktree, it is unpinned in the other.
  assert.deepEqual((await worker.request('script.pin', { key: `gradle:${master}::deploy`, pinned: false })).pins, [])
  assert.deepEqual((await worker.request('usage.clear')).sections.flatMap((section) => section.rows), [])
  assert.deepEqual(worker.refusals, [])
})

test('a script of another worktree runs there, and Orca stays where it is', async () => {
  const host = twoWorktrees({ pins: ['gradle:{git:shop}::build'] }, { shellSyntax: 'posix' })
  const worker = await mountWorker(plugin, { host })
  const row = (await worker.request('runner.state')).sections[1].rows[0]
  const { key, command: _command, place: _place, count: _count, pinned: _pinned, ...input } = row
  const { sections } = await worker.request('script.run', input)
  assert.deepEqual((host.callsOf('terminal.create') as { workspaceId: string }[]).map((call) => call.workspaceId), ['ws-2'])
  assert.deepEqual(plainCommands(host), [`cd ${GRADLE_ROOT}/tools && ./gradlew build`])
  assert.equal(host.callsOf('terminal.focus').length, 0)
  assert.equal(sections[1].rows[0].count, 1)
  // Its terminal button does go there; the same script here is another run.
  await worker.request('script.focus', { key })
  assert.equal(host.callsOf('terminal.focus').length, 1)
  const here = sections[0].rows[0]
  await worker.request('script.run', { workspaceId: here.workspaceId, projectPath: here.projectPath, projectName: here.projectName, packageManager: here.packageManager, script: here.script, gradle: here.gradle })
  assert.equal(host.callsOf('terminal.focus').length, 2)
  assert.equal(host.callsOf('terminal.create').length, 2)
})

test('a click on the status bar opens the panel on the Frequent tab and clears the failure', async () => {
  let opened = 0
  const host = workspaceHost('local', { lastRun: { ...RUN, finishedAt: 5000, exitCode: 1 } })
  const worker = await mountWorker(pluginWith(async () => void opened++), { host })
  await sleep(20)
  assert.deepEqual(await worker.request('panel.tab'), { tab: null })
  await worker.command('show-frequent')
  await sleep(20)
  assert.equal(opened, 1)
  assert.deepEqual(worker.posts.filter((post) => post.event === 'panel.show').map((post) => post.payload), [{ tab: 'frequent' }])
  assert.deepEqual(await worker.request('panel.tab'), { tab: 'frequent' })
  assert.deepEqual(statuses(host), ['danger play', 'neutral play'])

  const failing = await mountWorker(pluginWith(async () => Promise.reject(new Error('no workspace'))), { host: workspaceHost('local') })
  await assert.rejects(failing.command('show-frequent'))
  assert.ok(failing.logs.some((line) => line.includes('no workspace')))
})

test('the status bar item can be hidden', async () => {
  const host = workspaceHost('local', { runs: [RUN] }, ROOT, { showInStatusBar: 'never' })
  await mountWorker(plugin, { host })
  await sleep(20)
  assert.deepEqual(statuses(host), ['hidden'])
})

/** What Gradle listed for every fixture build, saved as the plugin saves it. */
const saveTaskLists = (): void => {
  ensureDir(`${CACHE}/gradle`)
  for (const name of ['shop', 'stray', 'tools']) {
    const build = `${GRADLE_ROOT}/${name}`
    const file = `${CACHE}/gradle/${createHash('sha256').update(build).digest('hex').slice(0, 32)}.json`
    writeFileSync(file, JSON.stringify({ version: 1, build, fingerprint: 'old', listedAt: 1, error: null, tasks: { '': [{ name: 'build', group: 'build', description: '' }] } }))
  }
}

test('never runs the Gradle of a build nobody asked about', async () => {
  const old = { 'gradleTasks:/old/build': { chunks: 1 }, 'gradleTasks:/old/build#0': '{}', pins: ['k'] }
  const host = workspaceHost('local', old, GRADLE_ROOT)
  const worker = await mountWorker(plugin, { host })
  const { builds } = await worker.request('scripts.scan', {})
  assert.deepEqual(builds.map((build) => build.tasks), ['files', 'files', 'files'])
  assert.ok(!worker.logs.some((line) => line.includes('listing Gradle tasks')))
  await sleep(20)
  assert.deepEqual(Object.keys(host.data().storage), ['pins'], 'task lists of older versions leave the storage')
})

test('scans Gradle builds: includeFlat modules, wrappers and saved task lists', async () => {
  saveTaskLists()
  const worker = await mountWorker(plugin, { host: workspaceHost('local', {}, GRADLE_ROOT) })
  const { projects, builds } = await worker.request('scripts.scan', {})
  assert.deepEqual(builds.map((b) => [b.name, b.relPath, b.moduleCount, b.tasks, b.stale, b.wrapperDir !== null]), [
    ['shop', 'shop', 2, 'gradle', true, true],
    ['stray', 'stray', 0, 'gradle', true, false],
    ['tools', 'tools', 1, 'gradle', true, true]
  ])
  assert.deepEqual(projects.filter((p) => p.gradle?.buildId === `${GRADLE_ROOT}/shop`).map((p) => p.name), ['shop', ':app', ':lib'])
})

test('runs a Gradle task from the build folder with the wrapper', async () => {
  const host = workspaceHost('local', {}, GRADLE_ROOT, { shellSyntax: 'posix', gradleArgs: '--offline' })
  const worker = await mountWorker(plugin, { host })
  const { projects } = await worker.request('scripts.scan', {})
  const app = projects.find((p) => p.name === ':app')!
  await worker.request('script.run', { workspaceId: 'ws-1', projectPath: app.path, projectName: app.name, packageManager: 'gradle', script: 'clean', gradle: app.gradle })
  assert.deepEqual(plainCommands(host), [`cd ${GRADLE_ROOT}/shop && ./gradlew :app:clean --offline`])
})

const SHOP = `${GRADLE_ROOT}/shop`
const LINE = { buildId: SHOP, module: null, line: ':app:seedDB && :app:deploy' }
/** Marks the nth started command as done with its first step, the way its shell does. */
const endStep = (host: Host, step: number, nth = -1) => writeFileSync(/[\w:/.-]+\/runs\/[a-z0-9]+\.step/.exec(commands(host).at(nth) ?? '')![0], `${step}\n`)

test('a saved command: pinned at once, run step by step, changed and deleted', async () => {
  const host = workspaceHost('local', {}, GRADLE_ROOT, { shellSyntax: 'posix', askBeforeRunning: '' })
  const worker = await mountWorker(plugin, { host })
  await worker.request('scripts.scan', {})
  const { sections } = await worker.request('command.save', { ...LINE, name: ' Reset  DB ' })
  const row = sections[0].rows[0]
  assert.deepEqual([row.title, row.place, row.pinned, row.count], ['Reset DB', 'seedDB → deploy', true, 0])
  await assert.rejects(worker.request('command.save', { ...LINE, name: 'reset db' }), /already a command named reset db/)
  await assert.rejects(worker.request('command.save', { ...LINE, name: '' }), /a name/)
  await assert.rejects(worker.request('command.save', { ...LINE, name: 'x', line: ':app:a &&' }), /both sides/)

  const { key, title: _title, command: _command, place: _place, count: _count, pinned: _pinned, ...input } = row
  const started = await worker.request('script.run', input)
  const step = /\S+\.step/.exec(commands(host)[0])![0]
  assert.deepEqual(plainCommands(host), [`cd ${SHOP} && ./gradlew :app:seedDB && echo 1 >| ${step} && ./gradlew :app:deploy`])
  assert.deepEqual((host.callsOf('terminal.create') as { title: string }[]).map((call) => call.title), ['Reset DB · shop'])
  assert.equal(started.runs[0].command, `cd ${SHOP} && ./gradlew :app:seedDB && ./gradlew :app:deploy`, 'shown without what follows the steps')
  endStep(host, 1)
  assert.equal((await worker.request('runner.state')).runs[0].step, 1)
  endRun(host, 1)
  await worker.request('runner.state')
  await sleep(20)
  assert.deepEqual((host.callsOf('notifications.show') as { title: string; body: string }[]).map(({ title, body }) => [title, body.replace(/after .*/, '')]), [
    ['❌ Reset DB', 'Failed at step 2 of 2, :app:deploy (exit code 1) ']
  ])

  // Changed: the same pin and count, and a restart runs what it says now, from the first step.
  const [saved] = (await worker.request('scripts.scan', {})).projects.flatMap((project) => project.scripts).filter((script) => script.saved)
  const changed = await worker.request('command.save', { ...LINE, id: saved.saved!.id, name: 'Redeploy', line: ':app:deploy && :app:check' })
  assert.deepEqual(changed.sections[0].rows.map((one) => [one.title, one.pinned, one.count]), [['Redeploy', true, 1]])
  const again = await worker.request('script.restart', { key })
  assert.match(plainCommands(host)[1], /:app:deploy && echo 1 .* :app:check$/)
  assert.deepEqual([again.runs[0].title, again.runs[0].step, again.runs[0].finishedAt], ['Redeploy', undefined, undefined])

  // Deleted while it runs: the run stays, its pin and count go.
  const left = await worker.request('command.remove', { id: saved.saved!.id })
  assert.deepEqual(left.sections[0].rows.map((one) => [one.title, one.pinned, one.count]), [['Redeploy', false, 0]])
  await worker.request('script.stop', { key })
  assert.deepEqual(host.data().storage.commands, [])
  await assert.rejects(worker.request('script.run', input), /was deleted/)
})

test('a command run once is followed like any other, but neither saved nor counted', async () => {
  const host = workspaceHost('local', {}, GRADLE_ROOT, { shellSyntax: 'powershell' })
  const worker = await mountWorker(plugin, { host })
  await worker.request('scripts.scan', {})
  const { runs, sections } = await worker.request('command.run', { workspaceId: 'ws-1', buildId: SHOP, module: 'app', line: 'clean -x test && :lib:build' })
  assert.deepEqual([runs[0].line, runs[0].title], [':app:clean -x test && :lib:build', undefined])
  assert.match(commands(host)[0], /gradlew\.bat :app:clean -x test; if \(\$LASTEXITCODE -eq 0\) \{ .*gradlew\.bat :lib:build \}/)
  assert.equal(sections[0].rows.length, 1)
  assert.deepEqual([host.data().storage.usage ?? [], host.data().storage.commands ?? [], host.data().storage.pins ?? []], [[], [], []])
  // Its restart runs the same line.
  await worker.request('script.restart', { key: runs[0].key })
  assert.equal(host.callsOf('terminal.create').length, 2)
})

test('tasks of the setting "Ask before running" start only once confirmed, whatever runs them', async () => {
  const host = workspaceHost('local', {}, GRADLE_ROOT, { shellSyntax: 'posix' })
  const worker = await mountWorker(plugin, { host })
  const app = (await worker.request('scripts.scan', {})).projects.find((p) => p.name === ':app')!
  const started = () => host.callsOf('terminal.create').length
  const task = { workspaceId: 'ws-1', projectPath: app.path, projectName: app.name, packageManager: 'gradle' as const, script: 'seedDB', gradle: app.gradle }
  assert.equal((await worker.request('script.run', task)).ask, true)
  const once = { ...LINE, workspaceId: 'ws-1' }
  assert.equal((await worker.request('command.run', once)).ask, true)
  assert.equal(started(), 0)
  const sure = await worker.request('command.run', { ...once, sure: true })
  assert.deepEqual([sure.ask, started()], [undefined, 1])
  // It runs: going to its terminal asks nothing, starting it again does and leaves the run alone.
  assert.equal((await worker.request('command.run', once)).ask, undefined)
  assert.equal((await worker.request('script.restart', { key: sure.runs[0].key })).ask, true)
  assert.deepEqual([started(), host.callsOf('terminal.close').length], [1, 0])
  assert.equal((await worker.request('script.restart', { key: sure.runs[0].key, sure: true })).ask, undefined)
  assert.deepEqual([started(), host.callsOf('terminal.close').length], [2, 1])
  // Not on the list.
  assert.equal((await worker.request('script.run', { ...task, script: 'clean' })).ask, undefined)
})

test('saved commands and completion in the other worktrees of a project', async () => {
  const host = twoWorktrees({}, { shellSyntax: 'posix', askBeforeRunning: '' })
  const worker = await mountWorker(plugin, { host })
  await worker.request('scripts.scan', {})
  // Gradle listed the tasks of the other worktree only.
  const other = `${GRADLE_ROOT}/tools`
  const file = (build: string) => `${CACHE}/gradle/${createHash('sha256').update(build).digest('hex').slice(0, 32)}.json`
  rmSync(file(SHOP), { force: true })
  const listed = { '': [], app: [{ name: 'seedDB', group: 'database', description: 'Wipes it' }, { name: 'deploy', group: '', description: '' }] }
  writeFileSync(file(other), JSON.stringify({ version: 1, build: other, fingerprint: 'x', listedAt: 5, error: null, tasks: listed }))
  const fresh = await mountWorker(plugin, { host })
  await fresh.request('scripts.scan', {})
  const help = await fresh.request('command.help', { buildId: SHOP, module: null, line: 'ap seed', cursor: 7 })
  assert.deepEqual([help.source, help.items, help.notes], ['other', [{ path: ':app:seedDB', group: 'database', description: 'Wipes it' }], []])

  const { sections } = await fresh.request('command.save', { buildId: SHOP, module: 'app', name: 'Reset', line: 'seeddb && deploy' })
  assert.deepEqual(sections.map((section) => section.rows.map((row) => [row.title, row.command])), Array(2).fill([['Reset', 'gradlew :app:seedDB && gradlew :app:deploy']]))
  assert.deepEqual((host.data().storage.commands as { build: string }[]).map((one) => one.build), ['gradle:{git:shop}'])
  const { key: _key, title: _title, command: _command, place: _place, count: _count, pinned: _pinned, ...input } = sections[1].rows[0]
  await fresh.request('script.run', input)
  assert.match(plainCommands(host)[0], new RegExp(`^cd ${other} && \\./gradlew :app:seedDB && `))
  // Run from the panel, it is now offered before anything is typed? Only single tasks are.
  assert.deepEqual((await fresh.request('command.help', { buildId: SHOP, module: null, line: '', cursor: 0 })).items, [])
  saveTaskLists()
})

test('uses the local installation when chosen', async () => {
  const host = workspaceHost('local', {}, GRADLE_ROOT, { gradleDistribution: 'local', shellSyntax: 'powershell' })
  const worker = await mountWorker(plugin, { host })
  const { projects } = await worker.request('scripts.scan', {})
  const shop = projects.find((p) => p.name === 'shop')!
  assert.equal(shop.scripts[0].command, 'gradle build')
  await worker.request('script.run', { workspaceId: 'ws-1', projectPath: shop.path, projectName: 'shop', packageManager: 'gradle', script: 'build', gradle: shop.gradle })
  assert.deepEqual(plainCommands(host), [`Set-Location -LiteralPath '${GRADLE_ROOT}/shop' -ErrorAction Stop; gradle build`])
})

test('Gradle off: no builds', async () => {
  const worker = await mountWorker(plugin, { host: workspaceHost('local', {}, GRADLE_ROOT, { scanGradle: false }) })
  assert.deepEqual((await worker.request('scripts.scan', {})).builds, [])
})

test('a run that ends: exit code, true duration, notification; a click runs it again', async () => {
  const host = workspaceHost('local')
  const worker = await mountWorker(plugin, { host })
  await worker.request('script.run', INPUT)
  endRun(host, 2)
  await sleep(1300)
  const [run] = (await worker.request('runner.state')).runs
  assert.equal(run.exitCode, 2)
  assert.ok(run.finishedAt! - run.startedAt < 1000, 'the duration comes from the file, not from when it was noticed')
  assert.deepEqual(notices(host), ['❌ build'])
  assert.deepEqual(worker.refusals, [])
  // Finished: running it again closes the old terminal and opens a new one.
  await worker.request('script.run', INPUT)
  assert.equal(host.callsOf('terminal.close').length, 1)
  assert.equal(host.callsOf('terminal.create').length, 2)
})

test('a restarted run is followed like a new one, with the settings of now', async () => {
  // Restarts once replayed the saved command: one saved without its end marker never notified.
  const host = workspaceHost('local', { runs: [{ ...RUN, command: 'an old command line' }] }, ROOT, { shellSyntax: 'powershell' })
  const worker = await mountWorker(plugin, { host })
  await worker.request('script.restart', { key: RUN.key })
  assert.deepEqual(plainCommands(host), [`Set-Location -LiteralPath '/repo/web' -ErrorAction Stop; pnpm run dev`])
  endRun(host, 0)
  await worker.request('runner.state')
  await sleep(20)
  assert.deepEqual(notices(host), ['✅ dev'])
})

test('overlapping checks report a run once', async () => {
  const host = workspaceHost('local')
  const worker = await mountWorker(plugin, { host })
  await worker.request('script.run', INPUT)
  endRun(host, 0)
  await Promise.all(Array.from({ length: 5 }, () => worker.request('runner.state')))
  await sleep(20)
  assert.deepEqual(notices(host), ['✅ build'])
})

test('stopped runs are silent: Ctrl+C, and a terminal closed by hand that saves a failure', async () => {
  const host = workspaceHost('local')
  const worker = await mountWorker(plugin, { host })
  await worker.request('script.run', INPUT)
  endRun(host, 130)
  assert.equal((await worker.request('runner.state')).runs[0].exitCode, 130)

  ensureDir(`${CACHE}/runs`)
  writeFileSync(`${CACHE}/runs/closed01`, '1\n')
  const closed = workspaceHost('local', { runs: [{ ...RUN, id: 'closed01', terminalId: 'term-closed' }] })
  const other = await mountWorker(plugin, { host: closed })
  assert.deepEqual((await other.request('runner.state')).runs, [])
  await sleep(20)
  assert.deepEqual([...notices(host), ...notices(closed)], [])
})

test('runs that ended while Orca was closed are marked, without a notification', async () => {
  ensureDir(`${CACHE}/runs`)
  writeFileSync(`${CACHE}/runs/missed01`, '0\n')
  utimesSync(`${CACHE}/runs/missed01`, new Date(Date.now() - 600_000), new Date(Date.now() - 600_000))
  const host = workspaceHost('local', { runs: [{ ...RUN, id: 'missed01', startedAt: Date.now() - 700_000 }] })
  const worker = await mountWorker(plugin, { host })
  const [run] = (await worker.request('runner.state')).runs
  assert.equal(run.exitCode, 0)
  assert.equal(Math.round((run.finishedAt! - run.startedAt) / 1000), 100)
  await sleep(20)
  assert.deepEqual(notices(host), [])
})

test('keeps runs when Orca cannot list the terminals', async () => {
  const host = workspaceHost('local', { runs: [RUN] })
  host.respond('terminal.list', () => {
    throw hostError('unavailable')
  })
  const worker = await mountWorker(plugin, { host })
  assert.equal((await worker.request('runner.state')).runs.length, 1)
})

test('a double click opens one terminal; runs started together are all kept', async () => {
  const host = workspaceHost('local', { runs: [{ ...RUN, terminalId: 'term-closed' }] })
  const worker = await mountWorker(plugin, { host })
  await Promise.all([
    worker.request('script.run', INPUT),
    worker.request('script.run', INPUT),
    worker.request('script.run', { ...INPUT, script: 'lint' }),
    worker.request('runner.state')
  ])
  assert.equal(host.callsOf('terminal.create').length, 2)
  const { runs } = await worker.request('runner.state')
  assert.deepEqual(runs.map((run) => run.script).sort(), ['build', 'lint'])
  assert.deepEqual((host.data().storage.usage as { count: number }[]).map((entry) => entry.count), [1, 1])
  assert.deepEqual((host.data().storage.runs as unknown[]).length, 2)
})

test('forgets runs an older version saved: they cannot be followed', async () => {
  const { id: _id, ...old } = RUN
  const worker = await mountWorker(plugin, { host: workspaceHost('local', { runs: [old] }) })
  assert.deepEqual((await worker.request('runner.state')).runs, [])
})

test('the status bar follows the runs and keeps the last result, even after a restart of Orca', async () => {
  const host = workspaceHost('local')
  const worker = await mountWorker(plugin, { host })
  await worker.request('script.run', INPUT)
  endRun(host, 1)
  await worker.request('runner.state')
  await worker.request('script.stop', { key: '/repo/web::build' })
  await sleep(20)
  assert.deepEqual(statuses(host), ['neutral play', 'accent build (web)', 'danger play'])
  assert.deepEqual(worker.refusals, [])

  const restarted = workspaceHost('local', host.data().storage as Record<string, JsonValue>)
  await mountWorker(plugin, { host: restarted })
  await sleep(20)
  assert.deepEqual(statuses(restarted), ['danger play'])
})

test('build times: off by default, then read from what the logs of Gradle gained', async () => {
  const folder = `${CACHE}/gradle-home/daemon/8.14.8`
  ensureDir(folder)
  const server = 'org.gradle.launcher.daemon.server'
  const time = (ago: number) => new Date(Date.now() - ago * 60_000).toISOString().replace('Z', '+0000')
  const started = (ago: number, dir: string, names: string) =>
    `${time(ago)} [INFO] [${server}.DefaultIncomingConnectionHandler] Received command: Build{id=1, currentDir=${dir}}.\n${time(ago)} [DEBUG] [${server}.exec.EstablishBuildEnvironment] Configuring env variables: [${names}]\n`
  const ended = (ago: number) => `${time(ago)} [DEBUG] [${server}.exec.ExecuteBuild] The daemon has finished executing the build.\n`
  const minutes = (spent: { you: number; claude: number }) => [spent.you, spent.claude].map((ms) => Math.round(ms / 60_000))

  // Two days ago, whatever the time is now.
  const past = 2 * 24 * 60
  let text = started(past + 30, `${GRADLE_ROOT}/shop`, 'PATH') + ended(past + 20) + started(past + 10, `${GRADLE_ROOT}/shop`, 'PATH, CLAUDECODE')
  writeFileSync(`${folder}/daemon-1.out.log`, text)
  writeFileSync(`${folder}/daemon-1.lock`, text)
  const off = await mountWorker(plugin, { host: workspaceHost('local', {}, GRADLE_ROOT) })
  assert.equal(await off.request('build.times'), null)

  const host = workspaceHost('local', {}, GRADLE_ROOT, { trackBuildTimes: true })
  const worker = await mountWorker(plugin, { host })
  await worker.request('scripts.scan', {})
  const first = await worker.request('build.times')
  assert.deepEqual([minutes(first!.total), first!.today], [[10, 0], { you: 0, claude: 0 }])
  assert.deepEqual(first!.worktrees.map((row) => row.name), ['monorepo'])
  // Its last line is still being written.
  text += ended(past + 7).slice(0, 60)
  writeFileSync(`${folder}/daemon-1.out.log`, text)
  assert.deepEqual(minutes((await worker.request('build.times'))!.total), [10, 0])
  text += ended(past + 7).slice(60)
  writeFileSync(`${folder}/daemon-1.out.log`, text)
  assert.deepEqual(minutes((await worker.request('build.times'))!.total), [10, 3])
  // A shorter period leaves them out; a longer one finds them again. Gradle keeps no more than 14 days.
  const found = []
  for (const days of [2, 7, 90]) {
    host.respond('settings.get', { settings: { trackBuildTimes: true, buildTimesDays: days } })
    const answer = (await worker.request('build.times'))!
    found.push([answer.days, ...minutes(answer.total)])
  }
  assert.deepEqual(found, [[2, 0, 0], [7, 10, 3], [14, 10, 3]])
  // Of two deleted folders, the one in the temp folder was a copy, not a worktree.
  const gone = (root: string, ago: number) => started(ago, `${root}/shop`, 'CLAUDECODE') + ended(ago - 1)
  writeFileSync(`${folder}/daemon-2.out.log`, gone(`${CACHE}/copy`, past) + gone('/no-such-folder/FIX-1', past - 5))
  assert.deepEqual((await worker.request('build.times'))!.worktrees.map((row) => [row.name, row.gone]), [['monorepo', false], ['FIX-1', true]])
  rmSync(`${folder}/daemon-2.out.log`, { force: true })
  // Gradle deletes its old logs.
  rmSync(`${folder}/daemon-1.out.log`, { force: true })
  assert.deepEqual((await worker.request('build.times'))!.worktrees, [])
  assert.deepEqual(worker.refusals, [])
})

test('cleans up its test folder', () => rmSync(CACHE, { recursive: true, force: true }))
