// Runs src/worker.ts's activate(orca) over a mock host.
import { createHash } from 'node:crypto'
import { readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import type { JsonValue } from 'orca'
import { shellQuote } from './core/build-command'
import { isWindows } from './core/tool-run'
import { writeJar } from './fixtures/jar'
import { ensureDir } from './services/cache-dir'
import * as main from './worker'

/** The plugin's cache folder, for these tests only. */
const CACHE = `${tmpdir().replace(/\\/g, '/')}/orca-jvm-build-runner-test-${Date.now().toString(36)}`
process.env.JVM_BUILD_RUNNER_DIR = CACHE
/** Where Gradle's logs are looked for: never the real ones. */
process.env.GRADLE_USER_HOME = `${CACHE}/gradle-home`
/** Where Maven's downloads are looked for, unless a setting says otherwise. */
process.env.USERPROFILE = process.env.HOME = `${CACHE}/home`

/** A fixture folder as a file path; drops the leading slash of '/C:/...' on Windows. */
const fixture = (name: string): string =>
  decodeURIComponent(new URL(`./fixtures/${name}`, import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1')
/** Three builds: shop with its modules app and lib, tools with cli, and stray. */
const ROOT = fixture('gradle')
const SHOP = `${ROOT}/shop`

/** The plugin, with a fake in place of the command that opens its panel in the real Orca. */
const pluginWith = (openPanel: () => Promise<void>) => ({ default: main.activateWith(openPanel), deactivate: main.deactivate })
const plugin = pluginWith(async () => undefined)

const workspaceHost = (hostId: string, storage: Record<string, JsonValue> = {}, path = ROOT, settings = {}) =>
  mockHost({
    storage,
    settings,
    results: {
      'workspace.readContext': { workspaceId: 'ws-1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'ws-1', kind: 'worktree', name: 'demo', path, branch: 'main', hostId }], truncated: false },
      'terminal.create': { terminalId: 'term-9' },
      'terminal.list': { terminals: [{ id: 'term-9' }], truncated: false },
      'terminal.focus': { focused: true },
      'terminal.close': { closed: true },
      'terminal.sendText': { accepted: true },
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
  const file = /[^\s'">]+\/runs\/[a-z0-9]+/.exec(commands(host).at(nth) ?? '')![0]
  writeFileSync(file, `${exitCode}\n`)
}
const notices = (host: Host) => (host.callsOf('notifications.show') as { title: string }[]).map((call) => call.title)

const statuses = (host: Host) => (host.callsOf('statusBar.update') as { visible: boolean; text?: string; tone?: string; icon?: string }[]).map((call) => (call.visible ? `${call.tone} ${call.text || call.icon}` : 'hidden'))

const APP = { projectPath: `gradle:${SHOP}|:app`, projectName: ':app', tool: 'gradle' as const, target: { buildId: `gradle:${SHOP}`, module: 'app' } }
const RUN = {
  ...APP, id: 'run00001', key: `${APP.projectPath}::dev`, script: 'dev', terminalId: 'term-9', workspaceId: 'ws-1', command: `cd ${SHOP} && ./gradlew :app:dev`, startedAt: 1
}
const INPUT = { workspaceId: 'ws-1', ...APP, script: 'build' }

/** The plugin once a panel has looked for builds: tasks run in those it found. */
const scanned = async (host: Host) => {
  const worker = await mountWorker(plugin, { host })
  await worker.request('scripts.scan', {})
  return worker
}

test('scans the focused local workspace', async () => {
  const worker = await mountWorker(plugin, { host: workspaceHost('local') })
  const result = await worker.request('scripts.scan', {})
  assert.equal(result.notice, null)
  assert.deepEqual(result.builds.map((build) => build.name), ['shop', 'stray', 'tools'])
  assert.deepEqual(worker.refusals, [])
})

test('a search answers from the last scan, unless it was of another workspace', async () => {
  const host = workspaceHost('local')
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

test('runs a task in a new terminal, then focuses it instead of running twice', async () => {
  const host = workspaceHost('local')
  const worker = await scanned(host)
  const state = await worker.request('script.run', INPUT)
  assert.deepEqual((host.callsOf('terminal.create') as { title: string }[]).map((call) => call.title), ['build · :app'])
  assert.deepEqual(plainCommands(host), [`cd ${SHOP} && ./gradlew :app:build`])
  assert.equal(state.runs[0].command, `cd ${SHOP} && ./gradlew :app:build`)
  assert.deepEqual(state.runs.map((r) => r.terminalId), ['term-9'])
  assert.deepEqual(host.data().storage.usage, [{ key: `gradle:{${ROOT}}/shop|:app::build`, count: 1, lastRunAt: state.runs[0].startedAt }])

  await worker.request('script.run', INPUT)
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

test('a terminal Orca refuses to close: its task stays listed, and is not started twice', async () => {
  const host = workspaceHost('local', { runs: [RUN] })
  host.respond('terminal.close', () => {
    throw hostError('action_failed')
  })
  const worker = await scanned(host)
  await assert.rejects(worker.request('script.stop', { key: RUN.key }), /did not let the plugin close/)
  await assert.rejects(worker.request('script.restart', { key: RUN.key }), /did not let the plugin close/)
  assert.deepEqual((await worker.request('runner.state')).runs.map((run) => run.key), [RUN.key])
  assert.equal(host.callsOf('terminal.create').length, 0)
  // Refused because it is gone: there is nothing left to stop.
  host.respond('terminal.list', () => ({ terminals: [], truncated: false }))
  assert.deepEqual((await worker.request('script.stop', { key: RUN.key })).runs, [])
})

test('a run whose build is gone is not ended by a restart that cannot start it again', async () => {
  const gone = { ...RUN, target: { buildId: 'gradle:/gone', module: '' } }
  const host = workspaceHost('local', { runs: [gone] })
  const worker = await scanned(host)
  await assert.rejects(worker.request('script.restart', { key: RUN.key }), /no longer in the workspace/)
  assert.equal(host.callsOf('terminal.close').length, 0)
  assert.equal((await worker.request('runner.state')).runs.length, 1)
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
  const host = workspaceHost('local', storage, `${ROOT}/shop`, settings)
  host.respond('workspace.list', () => ({
    workspaces: [
      { id: 'ws-1', kind: 'worktree', name: 'fix', project: 'shop', projectId: 'git:shop', path: `${ROOT}/shop`.replace(/\//g, '\\'), branch: 'fix', hostId: 'local' },
      { id: 'ws-2', kind: 'worktree', name: 'master', project: 'shop', projectId: 'git:shop', path: `${ROOT}/tools`, branch: 'master', hostId: 'local' },
      { id: 'ws-3', kind: 'worktree', name: 'api', project: 'api', projectId: 'git:api', path: `${ROOT}/stray`, branch: 'main', hostId: 'local' }
    ],
    truncated: false
  }))
  return host
}

test('pins and counts are shared by the worktrees of a project, those saved under a folder included', async () => {
  const old = (root: string, count: number) => ({ key: `gradle:${root}::build`, projectPath: `gradle:${root}`, projectName: 'shop', script: 'build', count, lastRunAt: count })
  const [fix, master] = [`${ROOT}/shop`, `${ROOT}/tools`]
  const host = twoWorktrees({ pins: [`gradle:${fix}::deploy`, `gradle:${master}::deploy`], usage: [old(fix, 2), old(master, 3)] })
  const worker = await mountWorker(plugin, { host })
  const state = await worker.request('runner.state')
  assert.deepEqual(state.sections.map(({ name, hint, rows }) => [name, hint, rows.map((row) => [row.script, row.pinned, row.count])]), [
    ['demo', 'you are here', [['deploy', true, 0], ['build', false, 5]]],
    ['master', '', [['deploy', true, 0], ['build', false, 5]]]
  ])
  assert.deepEqual(state.pins, [`gradle:${fix}::deploy`, `gradle:${master}::deploy`], 'the All tab of either marks it')
  assert.deepEqual(host.data().storage.pins, ['gradle:{git:shop}::deploy'])

  // Unpinned in one worktree, it is unpinned in the other.
  assert.deepEqual((await worker.request('script.pin', { key: `gradle:${master}::deploy`, pinned: false })).pins, [])
  assert.deepEqual((await worker.request('usage.clear')).sections.flatMap((section) => section.rows), [])
  assert.deepEqual(worker.refusals, [])
})

test('a task of another worktree runs there, and Orca stays where it is', async () => {
  const host = twoWorktrees({ pins: ['gradle:{git:shop}::build'] }, { shellSyntax: 'posix' })
  const worker = await mountWorker(plugin, { host })
  const row = (await worker.request('runner.state')).sections[1].rows[0]
  const { key, command: _command, place: _place, count: _count, pinned: _pinned, ...input } = row
  const { sections } = await worker.request('script.run', input)
  assert.deepEqual((host.callsOf('terminal.create') as { workspaceId: string }[]).map((call) => call.workspaceId), ['ws-2'])
  assert.deepEqual(plainCommands(host), [`cd ${ROOT}/tools && ./gradlew build`])
  assert.equal(host.callsOf('terminal.focus').length, 0)
  assert.equal(sections[1].rows[0].count, 1)
  // Its terminal button does go there; the same script here is another run.
  await worker.request('script.focus', { key })
  assert.equal(host.callsOf('terminal.focus').length, 1)
  const here = sections[0].rows[0]
  await worker.request('script.run', { workspaceId: here.workspaceId, projectPath: here.projectPath, projectName: here.projectName, tool: here.tool, script: here.script, target: here.target })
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
const listFile = (build: string): string => `${CACHE}/tasks/${createHash('sha256').update(build).digest('hex').slice(0, 32)}.json`
const saveTaskLists = (): void => {
  ensureDir(`${CACHE}/tasks`)
  for (const name of ['shop', 'stray', 'tools']) {
    const build = `gradle:${ROOT}/${name}`
    writeFileSync(listFile(build), JSON.stringify({ version: 1, build, fingerprint: 'old', listedAt: 1, error: null, tasks: { '': [{ name: 'build', group: 'build', description: '' }] } }))
  }
}

test('never runs the Gradle of a build nobody asked about', async () => {
  const worker = await mountWorker(plugin, { host: workspaceHost('local') })
  const { builds } = await worker.request('scripts.scan', {})
  assert.deepEqual(builds.map((build) => build.tasks), ['files', 'files', 'files'])
  assert.ok(!worker.logs.some((line) => line.includes('asking')))
})

test('scans Gradle builds: includeFlat modules, wrappers and saved task lists', async () => {
  saveTaskLists()
  const worker = await mountWorker(plugin, { host: workspaceHost('local') })
  const { projects, builds } = await worker.request('scripts.scan', {})
  assert.deepEqual(builds.map((b) => [b.name, b.relPath, b.moduleCount, b.tasks, b.stale, b.wrapperDir !== null]), [
    ['shop', 'shop', 2, 'listed', true, true],
    ['stray', 'stray', 0, 'listed', true, false],
    ['tools', 'tools', 1, 'listed', true, true]
  ])
  assert.deepEqual(projects.filter((p) => p.target.buildId === `gradle:${SHOP}`).map((p) => p.name), ['shop', ':app', ':lib'])
})

test('runs a Gradle task from the build folder with the wrapper', async () => {
  const host = workspaceHost('local', {}, ROOT, { shellSyntax: 'posix', gradleArgs: '--offline' })
  const worker = await mountWorker(plugin, { host })
  const { projects } = await worker.request('scripts.scan', {})
  const app = projects.find((p) => p.name === ':app')!
  await worker.request('script.run', { workspaceId: 'ws-1', projectPath: app.path, projectName: app.name, tool: 'gradle', script: 'clean', target: app.target })
  assert.deepEqual(plainCommands(host), [`cd ${ROOT}/shop && ./gradlew :app:clean --offline`])
})

const LINE = { buildId: `gradle:${SHOP}`, module: null, line: ':app:seedDB && :app:deploy' }
/** Marks the nth started command as done with its first step, the way its shell does. */
const endStep = (host: Host, step: number, nth = -1) => writeFileSync(/[^\s'">]+\/runs\/[a-z0-9]+\.step/.exec(commands(host).at(nth) ?? '')![0], `${step}\n`)

test('a saved command: pinned at once, run step by step, changed and deleted', async () => {
  const host = workspaceHost('local', {}, ROOT, { shellSyntax: 'posix' })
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
  const step = shellQuote(/[^\s'">]+\.step/.exec(commands(host)[0])![0])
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
  const host = workspaceHost('local', {}, ROOT, { shellSyntax: 'powershell' })
  const worker = await mountWorker(plugin, { host })
  await worker.request('scripts.scan', {})
  const { runs, sections } = await worker.request('command.run', { workspaceId: 'ws-1', buildId: `gradle:${SHOP}`, module: 'app', line: 'clean -x test && :lib:build' })
  assert.deepEqual([runs[0].line, runs[0].title], [':app:clean -x test && :lib:build', undefined])
  assert.match(commands(host)[0], /gradlew\.bat :app:clean -x test; if \(\$LASTEXITCODE -eq 0\) \{ .*gradlew\.bat :lib:build \}/)
  assert.equal(sections[0].rows.length, 1)
  assert.deepEqual([host.data().storage.usage ?? [], host.data().storage.commands ?? [], host.data().storage.pins ?? []], [[], [], []])
  // Its restart runs the same line.
  await worker.request('script.restart', { key: runs[0].key })
  assert.equal(host.callsOf('terminal.create').length, 2)
})

test('saved commands and completion in the other worktrees of a project', async () => {
  const host = twoWorktrees({}, { shellSyntax: 'posix' })
  const worker = await mountWorker(plugin, { host })
  await worker.request('scripts.scan', {})
  // Gradle listed the tasks of the other worktree only.
  const other = `${ROOT}/tools`
  rmSync(listFile(`gradle:${SHOP}`), { force: true })
  const listed = { '': [], app: [{ name: 'seedDB', group: 'database', description: 'Wipes it' }, { name: 'deploy', group: '', description: '' }] }
  writeFileSync(listFile(`gradle:${other}`), JSON.stringify({ version: 1, build: `gradle:${other}`, fingerprint: 'x', listedAt: 5, error: null, tasks: listed }))
  const fresh = await mountWorker(plugin, { host })
  await fresh.request('scripts.scan', {})
  const help = await fresh.request('command.help', { buildId: `gradle:${SHOP}`, module: null, line: 'ap seed', cursor: 7 })
  assert.deepEqual([help.source, help.items, help.notes], ['other', [{ path: ':app:seedDB', group: 'database', description: 'Wipes it' }], []])

  const { sections } = await fresh.request('command.save', { buildId: `gradle:${SHOP}`, module: 'app', name: 'Reset', line: 'seeddb && deploy' })
  assert.deepEqual(sections.map((section) => section.rows.map((row) => [row.title, row.command])), Array(2).fill([['Reset', 'gradlew :app:seedDB && gradlew :app:deploy']]))
  assert.deepEqual((host.data().storage.commands as { build: string }[]).map((one) => one.build), ['gradle:{git:shop}'])
  const { key: _key, title: _title, command: _command, place: _place, count: _count, pinned: _pinned, ...input } = sections[1].rows[0]
  await fresh.request('script.run', input)
  assert.match(plainCommands(host)[0], new RegExp(`^cd ${other} && \\./gradlew :app:seedDB && `))
  // Run from the panel, it is now offered before anything is typed? Only single tasks are.
  assert.deepEqual((await fresh.request('command.help', { buildId: `gradle:${SHOP}`, module: null, line: '', cursor: 0 })).items, [])
  saveTaskLists()
})

test('uses the local installation when chosen', async () => {
  const host = workspaceHost('local', {}, ROOT, { gradleDistribution: 'local', shellSyntax: 'powershell' })
  const worker = await mountWorker(plugin, { host })
  const { projects } = await worker.request('scripts.scan', {})
  const shop = projects.find((p) => p.name === 'shop')!
  assert.equal(shop.scripts[0].command, 'gradle build')
  await worker.request('script.run', { workspaceId: 'ws-1', projectPath: shop.path, projectName: 'shop', tool: 'gradle', script: 'build', target: shop.target })
  assert.deepEqual(plainCommands(host), [`Set-Location -LiteralPath '${ROOT}/shop' -ErrorAction Stop; gradle build`])
})

test('a run that ends: exit code, true duration, notification; a click runs it again', async () => {
  const host = workspaceHost('local')
  const worker = await scanned(host)
  await worker.request('script.run', INPUT)
  endRun(host, 2)
  await sleep(1300)
  const [run] = (await worker.request('runner.state')).runs
  assert.equal(run.exitCode, 2)
  assert.ok(run.finishedAt! - run.startedAt < 1000, 'the duration comes from the file, not from when it was noticed')
  assert.deepEqual(notices(host), ['❌ :app:build'])
  assert.deepEqual(worker.refusals, [])
  // Finished: running it again closes the old terminal and opens a new one.
  await worker.request('script.run', INPUT)
  assert.equal(host.callsOf('terminal.close').length, 1)
  assert.equal(host.callsOf('terminal.create').length, 2)
})

test('a restarted run is followed like a new one, with the settings of now', async () => {
  // Restarts once replayed the saved command: one saved without its end marker never notified.
  const host = workspaceHost('local', { runs: [{ ...RUN, command: 'an old command line' }] }, ROOT, { shellSyntax: 'powershell' })
  const worker = await scanned(host)
  await worker.request('script.restart', { key: RUN.key })
  assert.deepEqual(plainCommands(host), [`Set-Location -LiteralPath '${SHOP}' -ErrorAction Stop; .\\gradlew.bat :app:dev`])
  endRun(host, 0)
  await worker.request('runner.state')
  await sleep(20)
  assert.deepEqual(notices(host), ['✅ :app:dev'])
})

test('overlapping checks report a run once', async () => {
  const host = workspaceHost('local')
  const worker = await scanned(host)
  await worker.request('script.run', INPUT)
  endRun(host, 0)
  await Promise.all(Array.from({ length: 5 }, () => worker.request('runner.state')))
  await sleep(20)
  assert.deepEqual(notices(host), ['✅ :app:build'])
})

test('stopped runs are silent: Ctrl+C, and a terminal closed by hand that saves a failure', async () => {
  const host = workspaceHost('local')
  const worker = await scanned(host)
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
  const worker = await scanned(host)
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

test('forgets stored runs that cannot be followed, or started again', async () => {
  const { id: _id, ...nameless } = RUN
  const { target: _target, ...older } = RUN
  const worker = await mountWorker(plugin, { host: workspaceHost('local', { runs: [nameless, older], lastRun: { ...older, finishedAt: 5, exitCode: 1 } }) })
  assert.deepEqual((await worker.request('runner.state')).runs, [])
  assert.ok(!worker.logs.some((line) => line.includes('failed')))
})

test('the status bar follows the runs and keeps the last result, even after a restart of Orca', async () => {
  const host = workspaceHost('local')
  const worker = await scanned(host)
  await worker.request('script.run', INPUT)
  endRun(host, 1)
  await worker.request('runner.state')
  await worker.request('script.stop', { key: `${APP.projectPath}::build` })
  await sleep(20)
  assert.deepEqual(statuses(host), ['neutral play', 'accent :app:build', 'danger play'])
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
  let text = started(past + 30, `${ROOT}/shop`, 'PATH') + ended(past + 20) + started(past + 10, `${ROOT}/shop`, 'PATH, CLAUDECODE')
  writeFileSync(`${folder}/daemon-1.out.log`, text)
  writeFileSync(`${folder}/daemon-1.lock`, text)
  const off = await mountWorker(plugin, { host: workspaceHost('local') })
  assert.equal(await off.request('build.times'), null)

  const host = workspaceHost('local', {}, ROOT, { trackBuildTimes: true })
  const worker = await mountWorker(plugin, { host })
  await worker.request('scripts.scan', {})
  const first = await worker.request('build.times')
  assert.deepEqual([minutes(first!.total), first!.today], [[10, 0], { you: 0, claude: 0 }])
  assert.deepEqual(first!.worktrees.map((row) => row.name), ['demo'])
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
  assert.deepEqual((await worker.request('build.times'))!.worktrees.map((row) => [row.name, row.gone]), [['demo', false], ['FIX-1', true]])
  rmSync(`${folder}/daemon-2.out.log`, { force: true })
  // Gradle deletes its old logs.
  rmSync(`${folder}/daemon-1.out.log`, { force: true })
  assert.deepEqual((await worker.request('build.times'))!.worktrees, [])
  assert.deepEqual(worker.refusals, [])
})

/** Two folders: shop, a Maven build whose module e2e only a profile has, and both, with a Gradle and a Maven build. */
const JAVA = fixture('maven')
const M2 = `${CACHE}/m2`
const MAVEN = { shellSyntax: 'posix', mavenArgs: `-Dmaven.repo.local=${M2}` }
const STORE = `maven:${JAVA}/shop`
const download = (groupId: string, artifactId: string, prefix: string, ...goals: string[]) => {
  const dir = `${M2}/${groupId.replace(/\./g, '/')}/${artifactId}/1.0`
  ensureDir(dir)
  const mojos = goals.map((goal) => `<mojo><goal>${goal}</goal><description>Does ${goal}. Or not.</description></mojo>`)
  writeJar(`${dir}/${artifactId}-1.0.jar`, { 'META-INF/maven/plugin.xml': `<plugin><goalPrefix>${prefix}</goalPrefix><mojos>${mojos.join('')}</mojos></plugin>` })
}

test('Maven: phases and the goals of downloaded plugins, next to a Gradle build', async () => {
  download('org.flywaydb', 'flyway-maven-plugin', 'flyway', 'info', 'migrate')
  const worker = await mountWorker(plugin, { host: workspaceHost('local', {}, JAVA, MAVEN) })
  const { builds, projects } = await worker.request('scripts.scan', { open: [`${STORE}|:app`] })
  assert.deepEqual(builds.map((one) => [one.id, one.moduleCount, one.tasks, one.missing]), [
    [`gradle:${JAVA}/both`, 0, 'files', []], [`maven:${JAVA}/both`, 0, 'listed', []], [STORE, 5, 'files', ['exec-maven-plugin']]
  ])
  const app = projects.find((project) => project.path === `${STORE}|:app`)!
  assert.deepEqual([app.name, app.scripts.length, app.scripts.at(-2)], ['shop-app', 11, { name: 'flyway:info', command: 'mvnw -pl app flyway:info', description: 'Does info.' }])
  assert.deepEqual(worker.refusals, [])
})

test('Maven: runs a phase with the modules it needs, and a goal where its plugin is', async () => {
  const host = workspaceHost('local', {}, JAVA, MAVEN)
  const worker = await scanned(host)
  const inModule = (module: string, projectName: string, script: string) => ({ workspaceId: 'ws-1', projectPath: module ? `${STORE}|:${module}` : STORE, projectName, tool: 'maven' as const, target: { buildId: STORE, module }, script })
  await worker.request('script.run', inModule('app', 'shop-app', 'test'))
  await worker.request('script.run', inModule('', 'shop', 'flyway:migrate'))
  const { sections } = await worker.request('script.run', inModule('e2e', 'shop-e2e', 'verify'))
  const run = (args: string) => `cd ${JAVA}/shop && ./mvnw ${args} ${shellQuote(`-Dmaven.repo.local=${M2}`)}`
  assert.deepEqual(plainCommands(host), [run('-pl app -am test'), run('-pl app flyway:migrate'), run('-Pe2e -pl e2e -am verify')])
  assert.deepEqual(sections[0].rows.map((row) => [row.command, row.projectName]).sort(), [
    ['mvnw -Pe2e -pl e2e -am verify', 'shop-e2e'], ['mvnw -pl app -am test', 'shop-app'], ['mvnw -pl app flyway:migrate', 'shop']
  ])
  endRun(host, 1, 0)
  await worker.request('runner.state')
  await sleep(20)
  assert.deepEqual(notices(host), ['❌ test @ shop-app'])

  host.respond('settings.get', { settings: { ...MAVEN, mavenAlsoMake: false, shellSyntax: 'powershell' } })
  await worker.request('script.restart', { key: `${STORE}|:app::test` })
  assert.match(plainCommands(host)[3], /; \.\\mvnw\.cmd -pl app test '-Dmaven\.repo\.local=/)
})

test('Maven: a typed line gets the modules it is for, and its options are completed', async () => {
  const host = workspaceHost('local', {}, JAVA, MAVEN)
  const worker = await scanned(host)
  const ask = (line: string, module: string | null = null) => worker.request('command.help', { buildId: STORE, module, line, cursor: line.length })
  assert.deepEqual((await ask('test -pl pri')).items, [{ path: 'libs/pricing', group: 'shop-pricing' }])
  const { items, notes, source } = await ask('packag && migr', 'app')
  assert.deepEqual([items, notes, source], [[{ path: 'flyway:migrate', group: 'shop-app', description: 'Does migrate.' }], ['Maven has no phase named packag.'], 'files'])

  const { sections } = await worker.request('command.save', { buildId: STORE, module: 'app', name: 'Migrate', line: 'mvn install -DskipTests && Flyway:Migrate' })
  assert.deepEqual(sections[0].rows.map((row) => [row.title, row.place, row.command]), [['Migrate', 'install → flyway:migrate', 'mvnw -pl app -am install -DskipTests && mvnw -pl app flyway:migrate']])
  const { runs } = await worker.request('command.run', { workspaceId: 'ws-1', buildId: STORE, module: null, line: 'clean verify -Pe2e' })
  assert.deepEqual([runs[0].tool, runs[0].projectPath, runs[0].line], ['maven', STORE, 'clean verify -Pe2e'])
  assert.deepEqual((await ask('')).items, [], 'nothing was run from a row yet')
})

/** The home folder of a Gradle or Maven that does nothing but print these lines and end. */
const fakeTool = (program: 'gradle' | 'mvn', exitCode: number, ...lines: string[]): string => {
  const home = `${CACHE}/${program}-${exitCode}`
  ensureDir(`${home}/bin`)
  writeFileSync(`${home}/bin/${program}`, `#!/bin/sh\n${lines.map((line) => `echo '${line}'\n`).join('')}exit ${exitCode}\n`, { mode: 0o755 })
  writeFileSync(`${home}/bin/${program}.${program === 'mvn' ? 'cmd' : 'bat'}`, `${lines.map((line) => `@echo ${line}\r\n`).join('')}@exit /b ${exitCode}\r\n`)
  return home
}

/** Waits until the plugin said so many times that a tool ended. */
const answers = async (worker: Awaited<ReturnType<typeof scanned>>, times: number): Promise<void> => {
  for (let i = 0; i < 200 && worker.posts.filter((post) => post.event === 'tasks.changed').length < times; i++) await sleep(50)
}

test('Gradle: the tasks a module gets from a shared script, once Gradle listed them', async () => {
  // Lists that other tests saved.
  rmSync(`${CACHE}/tasks`, { recursive: true, force: true })
  // Each shell that is asked for its variables leaves a line.
  const home = process.env.HOME!
  ensureDir(home)
  for (const file of ['.bash_profile', '.zprofile']) writeFileSync(`${home}/${file}`, 'echo asked >> "$HOME/asked"\n')
  const buildId = `gradle:${SHOP}`
  const settings = (home: string) => ({ gradleDistribution: 'local', gradleLocalPath: home })
  const host = workspaceHost('local', {}, ROOT, settings(fakeTool('gradle', 1, 'ERROR: JAVA_HOME is not set')))
  const worker = await scanned(host)
  const look = async () => {
    const { builds, projects } = await worker.request('scripts.scan', { open: [`${buildId}|:app`], query: '' })
    const { tasks, error } = builds.find((one) => one.id === buildId)!
    return { tasks, error, app: projects.find((one) => one.path === `${buildId}|:app`)!.scripts.map(({ name, description }) => (description ? `${name}: ${description}` : name)) }
  }
  await worker.request('tasks.refresh', { buildId })
  await answers(worker, 1)
  const failed = await look()
  const basic = ['assemble', 'bootRun', 'build', 'check', 'clean', 'test']
  assert.deepEqual([failed.tasks, failed.app], ['error', basic])
  assert.match(failed.error ?? '', /^Gradle failed \(exit code 1\)\.\nERROR: JAVA_HOME is not set\n\nThis ran with the variables of .+, so java must be found there\./)

  host.respond('settings.get', { settings: settings(fakeTool('gradle', 0, 'Build tasks', '-----------', 'app:deployToStaging - %OS%', 'app:test')) })
  // Like JAVA_HOME, Orca does not hand this one to plugins; every Windows has it.
  const { OS } = process.env
  delete process.env.OS
  await worker.request('tasks.refresh', { buildId })
  await answers(worker, 2)
  if (OS) process.env.OS = OS
  const listed = { tasks: 'listed', error: null, app: [`deployToStaging: ${isWindows() ? 'Windows_NT' : '%OS%'}`, 'test'] }
  assert.deepEqual(await look(), listed)

  host.respond('settings.get', { settings: settings(fakeTool('gradle', 1, 'no network')) })
  await worker.request('tasks.refresh', { buildId })
  await answers(worker, 3)
  assert.deepEqual(await look(), { ...listed, tasks: 'error', error: 'Gradle failed (exit code 1).\nno network' }, 'the last list stays')
  assert.equal(readFileSync(`${home}/asked`, 'utf8'), 'asked\nasked\n', 'only anew after a failure')
})

test('while tasks only load by a click, a failed listing is not brought up again after a restart of Orca', async () => {
  const buildId = `gradle:${SHOP}`
  const stateAfterRestart = async () => {
    const { builds } = await (await mountWorker(plugin, { host: workspaceHost('local', {}, ROOT, { listGradleTasks: false }) })).request('scripts.scan', {})
    const { tasks, error } = builds.find((one) => one.id === buildId)!
    return [tasks, error]
  }
  assert.deepEqual(await stateAfterRestart(), ['listed', null], 'the test above ended with a failure')
  // Version 0.2.1 saved failures.
  writeFileSync(listFile(buildId), JSON.stringify({ version: 1, build: buildId, fingerprint: 'x', listedAt: 1, tasks: null, error: 'JAVA_HOME is not set' }))
  assert.deepEqual(await stateAfterRestart(), ['files', null])
})

/** A Gradle project of its own, whose files a test can change. They are old unless it says otherwise. */
const ownProject = (name: string) => {
  const root = `${CACHE}/${name}`
  ensureDir(root)
  const write = (text: string, age = 60_000) => {
    writeFileSync(`${root}/build.gradle`, text)
    const at = new Date(Date.now() - age)
    utimesSync(`${root}/build.gradle`, at, at)
  }
  write('// one')
  return { root, id: `gradle:${root}`, write }
}

const LISTS = ['Build tasks', '-----------', 'deployToStaging']

/** What the panel does with a build it shows open: looks, and has it loaded when it is due. */
const opened = async (worker: Awaited<ReturnType<typeof scanned>>, id: string) => {
  const look = async () => {
    const { tasks, stale, error, auto, due } = (await worker.request('scripts.scan', {})).builds.find((one) => one.id === id)!
    return { tasks, stale, error, auto, due }
  }
  const before = await look()
  const { queued } = await worker.request('tasks.load', { buildIds: [id] })
  return { before, queued, look }
}

test('Gradle: an open build loads by itself, and again once its files changed and are still', async () => {
  const { root, id, write } = ownProject('auto')
  const worker = await scanned(workspaceHost('local', {}, root, { gradleDistribution: 'local', gradleLocalPath: fakeTool('gradle', 0, ...LISTS) }))
  const first = await opened(worker, id)
  assert.deepEqual([first.before.tasks, first.before.due, first.queued], ['files', true, true])
  const during = await first.look()
  assert.deepEqual([during.tasks, during.due], ['loading', false])
  await answers(worker, 1)
  const listed = { tasks: 'listed', stale: false, error: null, auto: 'on', due: false }
  assert.deepEqual(await first.look(), listed)
  assert.equal((await opened(worker, id)).queued, false, 'nothing changed')

  write('// two', 4000)
  const second = await opened(worker, id)
  assert.deepEqual([second.before.stale, second.before.due, second.queued], [true, true, true])
  assert.equal((await second.look()).tasks, 'waiting', 'changed 4 seconds ago')
  // Its turn, then its answer.
  await answers(worker, 3)
  assert.deepEqual(await second.look(), listed)
})

test('Gradle: the setting that compares build files by content', async () => {
  const { root, id, write } = ownProject('content')
  const settings = { gradleDistribution: 'local', gradleLocalPath: fakeTool('gradle', 0, ...LISTS) }
  const host = workspaceHost('local', {}, root, settings)
  const worker = await scanned(host)
  const { look } = await opened(worker, id)
  await answers(worker, 1)
  write('// one', 30_000)
  assert.equal((await look()).stale, true)
  host.respond('settings.get', { settings: { ...settings, compareContent: true } })
  assert.equal((await look()).stale, false)
  write('// two', 30_000)
  assert.equal((await look()).stale, true)
})

test('Gradle: after a failure nothing loads by itself until the person or the build files say so', async () => {
  const { root, id, write } = ownProject('failing')
  const settings = { gradleDistribution: 'local', gradleLocalPath: fakeTool('gradle', 1, 'token=secret') }
  const host = workspaceHost('local', {}, root, settings)
  const worker = await scanned(host)
  const { look } = await opened(worker, id)
  await answers(worker, 1)
  const failed = { tasks: 'error', stale: false, error: 'Gradle failed (exit code 1).\ntoken=secret', auto: 'on', due: false }
  assert.deepEqual(await look(), failed)
  assert.equal((await opened(worker, id)).queued, false)

  const restarted = await opened(await mountWorker(plugin, { host: workspaceHost('local', {}, root, settings) }), id)
  assert.deepEqual([restarted.before, restarted.queued], [{ ...failed, error: null }, false], 'nor after a restart of Orca')
  assert.ok(!readFileSync(listFile(id), 'utf8').includes('secret'), 'what the build printed is not saved')

  await worker.request('tasks.automatic', { buildId: id, on: false })
  const manual = { tasks: 'files', stale: false, error: null, auto: 'manual', due: false }
  assert.deepEqual(await look(), manual)
  assert.equal((await opened(worker, id)).queued, false)
  await worker.request('tasks.automatic', { buildId: id, on: true })
  assert.deepEqual(await look(), { ...manual, auto: 'on', due: true })

  assert.equal((await opened(worker, id)).queued, true)
  await answers(worker, 2)
  write('// fixed', 30_000)
  host.respond('settings.get', { settings: { ...settings, gradleLocalPath: fakeTool('gradle', 0, ...LISTS) } })
  assert.equal((await opened(worker, id)).queued, true)
  await answers(worker, 3)
  assert.equal((await look()).tasks, 'listed')
})

test('Gradle: a build that writes its own build files is not asked forever', async () => {
  const { root, id } = ownProject('restless')
  const home = fakeTool('gradle', 0, ...LISTS)
  const tool = `${home}/bin/gradle${isWindows() ? '.bat' : ''}`
  const plain = readFileSync(tool, 'utf8')
  // It adds a line to the file it runs beside.
  writeFileSync(tool, isWindows() ? `@echo // x>>build.gradle\r\n${plain}` : plain.replace('\n', '\necho "// x" >> build.gradle\n'), { mode: 0o755 })
  const worker = await scanned(workspaceHost('local', {}, root, { gradleDistribution: 'local', gradleLocalPath: home }))
  const { look } = await opened(worker, id)
  await answers(worker, 1)
  assert.equal((await look()).due, true, 'it could have been an edit')
  await worker.request('tasks.refresh', { buildId: id })
  await answers(worker, 2)
  assert.equal((await look()).due, false)
  writeFileSync(tool, plain, { mode: 0o755 })
})

test('with the setting off, and for Maven, only a click asks for the tasks', async () => {
  const { root, id } = ownProject('by-hand')
  const settings = { listGradleTasks: false, gradleDistribution: 'local', gradleLocalPath: fakeTool('gradle', 0, ...LISTS) }
  const worker = await scanned(workspaceHost('local', {}, root, settings))
  const { before, queued, look } = await opened(worker, id)
  assert.deepEqual([before.auto, before.due, queued], ['off', false, false])
  await worker.request('tasks.refresh', { buildId: id })
  await answers(worker, 1)
  assert.equal((await look()).tasks, 'listed')
  const maven = await opened(await scanned(workspaceHost('local', {}, JAVA, MAVEN)), STORE)
  assert.deepEqual([maven.before.auto, maven.queued], ['off', false])
})

test('Maven: why plugins are still missing after it was asked for them', async () => {
  const settings = (exitCode: number) => ({ ...MAVEN, mavenDistribution: 'local', mavenLocalPath: fakeTool('mvn', exitCode, 'no network') })
  const host = workspaceHost('local', {}, JAVA, settings(1))
  const worker = await scanned(host)
  const shop = async () => (await worker.request('scripts.scan', {})).builds.find((one) => one.id === STORE)!
  const [asked, during] = await Promise.all([worker.request('tasks.refresh', { buildId: STORE }), shop()])
  assert.deepEqual([asked, during.tasks], [{ listing: true }, 'loading'])
  await answers(worker, 1)
  const failed = await shop()
  assert.deepEqual([failed.tasks, failed.error], ['error', 'Maven failed (exit code 1).\nno network'])
  assert.ok(worker.logs.some((line) => line.includes('maven-dependency-plugin:resolve-plugins') && line.includes('-Pe2e')))

  // It ends well, but keeps them where nobody looks.
  host.respond('settings.get', { settings: settings(0) })
  await worker.request('tasks.refresh', { buildId: STORE })
  await answers(worker, 2)
  const inVain = await shop()
  assert.equal(inVain.tasks, 'error')
  assert.ok(inVain.error?.includes(`not in ${M2}.`) && inVain.error.includes('-Dmaven.repo.local'))

  download('org.codehaus.mojo', 'exec-maven-plugin', 'exec', 'java')
  const { tasks, error, missing } = await shop()
  assert.deepEqual([tasks, error, missing], ['listed', null, []])
})

test('build times are only looked for where there is a Gradle build', async () => {
  const worker = await scanned(workspaceHost('local', {}, `${JAVA}/shop`, { ...MAVEN, trackBuildTimes: true }))
  assert.equal(await worker.request('build.times'), null)
})

/** The exit file of the nth started command, which its step file is named after. */
const exitFileOf = (host: Host, nth = -1): string => /[^\s'">]+\/runs\/[a-z0-9]+/.exec(commands(host).at(nth) ?? '')![0]

const HOOKS = { before: 'docker compose up -d db', after: 'docker compose down', always: false }

test('hooks: kept for the project, run from the worktree around the task, a failed after command told apart', async () => {
  const host = workspaceHost('local')
  const worker = await scanned(host)
  const key = `${APP.projectPath}::build`
  await assert.rejects(worker.request('hooks.save', { key, ...HOOKS, before: 'a\nb' }), /one line/)
  const state = await worker.request('hooks.save', { key, ...HOOKS, after: ' docker compose down ' })
  assert.deepEqual(state.hooks, [{ key, ...HOOKS }])
  assert.deepEqual(host.data().storage.hooks, [{ key: `gradle:{${ROOT}}/shop|:app::build`, ...HOOKS }])

  await worker.request('script.run', INPUT)
  const [line] = commands(host)
  assert.ok(line.includes(`echo before >| ${shellQuote(`${exitFileOf(host)}.step`)} && ( cd ${ROOT} && eval 'docker compose up -d db' ) && echo 0 >| ${shellQuote(`${exitFileOf(host)}.step`)} && cd ${SHOP} && ./gradlew :app:build`), line)
  assert.ok(line.includes(`if [ $c -eq 0 ]; then echo after $c >> ${shellQuote(`${exitFileOf(host)}.step`).replace(/'/g, `'\\''`)}; ( cd ${ROOT} && eval '\\''docker compose down'\\'' )`), line)
  assert.equal((await worker.request('runner.state')).runs[0].command, `cd ${SHOP} && ./gradlew :app:build`, 'rows show the task')

  writeFileSync(`${exitFileOf(host)}.step`, 'before\n')
  assert.equal((await worker.request('runner.state')).runs[0].hook, 'before')
  assert.deepEqual(notices(host), [])
  writeFileSync(`${exitFileOf(host)}.step`, '0\n')
  await worker.request('runner.state')
  await sleep(20)
  assert.deepEqual(notices(host), ['✅ :app:build · before'])
  writeFileSync(`${exitFileOf(host)}.step`, '0\nafter 0\n')
  await worker.request('runner.state')
  await sleep(20)
  assert.deepEqual(notices(host), ['✅ :app:build · before', '✅ :app:build'], 'told while the after command runs')
  writeFileSync(exitFileOf(host), '0 3\n')
  const [run] = (await worker.request('runner.state')).runs
  assert.deepEqual([run.exitCode, run.afterCode, run.hook], [0, 3, 'after'])
  await sleep(20)
  assert.deepEqual(notices(host), ['✅ :app:build · before', '✅ :app:build', '❌ :app:build · after'])

  // Both empty: the task runs alone again.
  assert.deepEqual((await worker.request('hooks.save', { key, before: '', after: ' ', always: true })).hooks, [])
  await worker.request('script.run', INPUT)
  assert.deepEqual(plainCommands(host).at(-1), `cd ${SHOP} && ./gradlew :app:build`)
  assert.deepEqual(worker.refusals, [])
})

test('hooks show in every worktree of the project, and go with a deleted command', async () => {
  const host = twoWorktrees()
  const worker = await mountWorker(plugin, { host })
  const state = await worker.request('hooks.save', { key: `gradle:${ROOT}/tools::deploy`, ...HOOKS })
  assert.deepEqual(state.hooks.map((one) => one.key), [`gradle:${ROOT}/shop::deploy`, `gradle:${ROOT}/tools::deploy`])
  assert.deepEqual(host.data().storage.hooks, [{ key: 'gradle:{git:shop}::deploy', ...HOOKS }])
  await worker.request('scripts.scan', {})
  await worker.request('command.save', { buildId: `gradle:${ROOT}/shop`, module: null, name: 'Reset', line: 'clean' })
  const [{ id }] = host.data().storage.commands as { id: string }[]
  await worker.request('hooks.save', { key: `gradle:${ROOT}/shop::@${id}`, ...HOOKS })
  const left = await worker.request('command.remove', { id })
  assert.deepEqual(left.hooks.map((one) => one.key), [`gradle:${ROOT}/shop::deploy`, `gradle:${ROOT}/tools::deploy`])
})

test('■ on a task whose after command runs always: Ctrl+C, then the terminal closes once that command ended', async () => {
  const host = workspaceHost('local')
  const worker = await scanned(host)
  const key = `${APP.projectPath}::build`
  await worker.request('hooks.save', { key, ...HOOKS, always: true })
  await worker.request('script.run', INPUT)
  await worker.request('script.stop', { key })
  await worker.request('script.stop', { key })
  assert.deepEqual(host.callsOf('terminal.sendText'), [{ terminalId: 'term-9', text: '\x03' }], 'a second Ctrl+C would stop the after command')
  assert.equal(host.callsOf('terminal.close').length, 0)
  writeFileSync(`${exitFileOf(host)}.step`, '0\nafter 130\n')
  await sleep(400)
  assert.equal((await worker.request('runner.state')).runs[0].hook, 'after')
  writeFileSync(exitFileOf(host), '130 0\n')
  await sleep(600)
  assert.deepEqual(host.callsOf('terminal.close'), [{ terminalId: 'term-9' }])
  assert.deepEqual((await worker.request('runner.state')).runs, [])
  assert.deepEqual(notices(host), ['✅ :app:build · before', '✅ :app:build · after'], 'not the task, which was stopped')

  // Without "always", ■ closes the terminal at once.
  await worker.request('hooks.save', { key, ...HOOKS })
  await worker.request('script.run', INPUT)
  await worker.request('script.stop', { key })
  assert.equal(host.callsOf('terminal.sendText').length, 1)
  assert.equal(host.callsOf('terminal.close').length, 2)
})

test('run options: variables in the terminal, JVM options through the init script, nothing of them kept with the run', async () => {
  const host = workspaceHost('local')
  const worker = await scanned(host)
  const key = `${APP.projectPath}::build`
  const options = { before: '', after: '', always: false, env: [{ name: 'DB_URL', value: 'jdbc:h2:mem' }], profiles: 'dev', jvm: '-Xmx1g', args: '' }
  await assert.rejects(worker.request('hooks.save', { key, ...options, env: [{ name: 'A B', value: '1' }] }), /cannot be the name/)
  const state = await worker.request('hooks.save', { key, ...options })
  assert.deepEqual(state.hooks, [{ key, before: '', after: '', always: false, env: options.env, profiles: 'dev', jvm: '-Xmx1g' }])
  await worker.request('script.run', INPUT)
  const init = `${CACHE}/gradle/run-options.gradle`
  assert.deepEqual(plainCommands(host), [
    `export DB_URL=jdbc:h2:mem SPRING_PROFILES_ACTIVE=dev JVM_BUILD_RUNNER_OPTIONS='{"jvm":["-Xmx1g"],"args":[]}'; cd ${SHOP} && ./gradlew :app:build -I ${shellQuote(init)}`
  ])
  assert.match(readFileSync(init, 'utf8'), /System\.getenv\('JVM_BUILD_RUNNER_OPTIONS'\)/)
  const [run] = (await worker.request('runner.state')).runs
  assert.equal(run.command, `cd ${SHOP} && ./gradlew :app:build`, 'what agents see has no option')
  assert.equal(run.hooks, undefined)
  assert.ok(!JSON.stringify(host.data().storage.runs).includes('jdbc'), 'the run keeps no value')

  // A script keeps the variables and the profiles alone.
  const SCRIPTS = { buildId: `shell:${ROOT}`, module: null }
  const { sections } = await worker.request('command.save', { ...SCRIPTS, name: 'Start DB', line: 'db up' })
  const row = sections.flatMap((one) => one.rows).find((one) => one.title === 'Start DB')!
  const saved = await worker.request('hooks.save', { key: row.key, ...options, before: 'x', after: 'y' })
  assert.deepEqual(saved.hooks.find((one) => one.key === row.key), { key: row.key, before: '', after: '', always: false, env: options.env, profiles: 'dev' })
  assert.deepEqual(worker.refusals, [])
})

/** Big-endian ints and JDWP strings, as a JVM writes them. */
const jdwpInts = (...values: number[]): Uint8Array => {
  const bytes = new Uint8Array(values.length * 4)
  values.forEach((value, at) => new DataView(bytes.buffer).setUint32(at * 4, value))
  return bytes
}
const jdwpString = (text: string): Uint8Array => {
  const utf8 = new TextEncoder().encode(text)
  const bytes = new Uint8Array(4 + utf8.length)
  bytes.set(jdwpInts(utf8.length))
  bytes.set(utf8, 4)
  return bytes
}
const joined = (...parts: Uint8Array[]): Uint8Array => {
  const bytes = new Uint8Array(parts.reduce((sum, one) => sum + one.length, 0))
  parts.reduce((at, one) => (bytes.set(one, at), at + one.length), 0)
  return bytes
}

/** A JVM started with server=n: it connects to the debugger, and answers the handshake and what it is asked first. */
const fakeJvm = (port: number) => {
  const socket = connect({ host: '127.0.0.1', port })
  let buffer: Uint8Array = new Uint8Array(0)
  let greeted = false
  socket.on('data', (chunk) => {
    buffer = joined(buffer, chunk)
    if (!greeted) {
      if (buffer.length < 14) return
      buffer = buffer.subarray(14)
      greeted = true
      socket.write('JDWP-Handshake')
    }
    while (buffer.length >= 11) {
      const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
      const length = view.getUint32(0)
      if (buffer.length < length) return
      const [set, command] = [buffer[9], buffer[10]]
      const id = view.getUint32(4)
      buffer = buffer.subarray(length)
      // idSizes, then version: its description, JDWP's version, then the JVM's.
      const data = set === 1 && command === 7 ? jdwpInts(8, 8, 8, 8, 8) : set === 1 && command === 1 ? joined(jdwpString('Fake'), jdwpInts(17, 0), jdwpString('21'), jdwpString('Fake VM')) : new Uint8Array(0)
      const reply = joined(jdwpInts(11 + data.length, id), new Uint8Array([0x80, 0, 0]), data)
      socket.write(reply)
    }
  })
  return socket
}

test('debug: the debugger listens before the task starts, each of its JVMs connects to it, and ⟳ keeps its port', async () => {
  const host = workspaceHost('local')
  const worker = await scanned(host)
  await assert.rejects(worker.request('script.run', { ...INPUT, tool: 'shell', target: { buildId: `shell:${ROOT}`, module: '' }, debug: true }), /cannot be started in debug/)
  const { runs } = await worker.request('script.run', { ...INPUT, debug: true })
  const [{ id, key, debug: port }] = runs
  assert.ok(port && port > 1024)
  const init = `${CACHE}/gradle/run-options.gradle`
  assert.deepEqual(plainCommands(host), [
    `export JVM_BUILD_RUNNER_OPTIONS='{"jvm":["-agentlib:jdwp=transport=dt_socket,server=n,suspend=y,address=localhost:${port}"],"args":[]}'; cd ${SHOP} && ./gradlew :app:build -I ${shellQuote(init)}`
  ])
  assert.equal(runs[0].command, `cd ${SHOP} && ./gradlew :app:build`)
  assert.deepEqual((await worker.request('debug.state')).listening, [{ run: id, name: ':app:build', port, apps: 0 }], 'a task of a module says which')

  // Two JVMs of the task, such as the tests of two modules: each is an app of its own.
  const jvms = [fakeJvm(port), fakeJvm(port)]
  const ended = () => jvms.forEach((jvm) => jvm.destroy())
  for (let i = 0; i < 100 && (await worker.request('debug.state')).sessions.filter((one) => one.state === 'connected').length < 2; i++) await sleep(20)
  const state = await worker.request('debug.state').finally(ended)
  assert.deepEqual(state.sessions.map(({ connection }) => connection.name).sort(), [':app:build', ':app:build (2)'])
  assert.deepEqual(state.sessions.map(({ state: now, java }) => [now, java]), [['connected', '21'], ['connected', '21']])
  assert.equal(state.listening[0].apps, 2)
  for (let i = 0; i < 100 && (await worker.request('debug.state')).sessions.length; i++) await sleep(20)

  // ⟳ starts it in debug again, on the same port.
  await worker.request('script.restart', { key })
  const [again] = (await worker.request('runner.state')).runs
  assert.notEqual(again.id, id)
  assert.equal(again.debug, port)
  assert.match(plainCommands(host).at(-1)!, new RegExp(`address=localhost:${port}"`))
  assert.deepEqual((await worker.request('debug.state')).listening.map((one) => one.run), [again.id])

  // It succeeded, and no JVM connected: the person is told why.
  endRun(host, 0)
  await worker.request('runner.state')
  await sleep(50)
  assert.deepEqual(notices(host).filter((title) => title.startsWith('🐞')), ['🐞 :app:build'])
  const after = await worker.request('debug.state')
  assert.deepEqual(after.listening, [])
  assert.match(after.message ?? '', /:app:build ended, and started no Java app to debug/)

  // ▶ runs it as before, without the debugger.
  await worker.request('script.run', INPUT)
  assert.equal(plainCommands(host).at(-1), `cd ${SHOP} && ./gradlew :app:build`)
  assert.equal((await worker.request('runner.state')).runs[0].debug, undefined)
  assert.deepEqual(worker.refusals, [])
})

test('debug: a task in debug that is stopped lets its port go, and says nothing', async () => {
  const host = workspaceHost('local')
  const worker = await scanned(host)
  const { runs } = await worker.request('script.run', { ...INPUT, debug: true })
  await worker.request('script.stop', { key: runs[0].key })
  assert.deepEqual((await worker.request('debug.state')).listening, [])
  assert.deepEqual(notices(host), [])
})

test('cleans up its test folder', () => rmSync(CACHE, { recursive: true, force: true }))

test('a script: saved, pinned, run from the worktree, changed, restarted and deleted', async () => {
  const host = workspaceHost('local', {}, ROOT, { shellSyntax: 'posix' })
  const worker = await scanned(host)
  const SCRIPTS = { buildId: `shell:${ROOT}`, module: null }
  const { sections } = await worker.request('command.save', { ...SCRIPTS, name: 'Start DB', line: ' db up && db seed ' })
  const row = sections[0].rows[0]
  assert.deepEqual([row.title, row.place, row.command, row.pinned, row.tool], ['Start DB', 'db up && db seed', 'db up && db seed', true, 'shell'])
  await assert.rejects(worker.request('command.save', { ...SCRIPTS, name: 'start db', line: 'x' }), /already a command named/)
  await assert.rejects(worker.request('command.save', { ...SCRIPTS, name: 'x', line: ' ' }), /Write the command/)
  const listed = (await worker.request('scripts.scan', {})).projects.filter((project) => project.tool === 'shell')
  assert.deepEqual(listed.map((node) => node.scripts.map((script) => script.saved?.name)), [['Start DB']])

  const { key, title: _title, command: _command, place: _place, count: _count, pinned: _pinned, ...input } = row
  const { runs } = await worker.request('script.run', input)
  assert.deepEqual(plainCommands(host), [`( cd ${ROOT} && eval 'db up && db seed' )`])
  assert.equal(runs[0].title, 'Start DB')
  endRun(host, 3)
  await worker.request('runner.state')
  await sleep(20)
  // Its "&&" is the shell's: there is no step to name.
  assert.match((host.callsOf('notifications.show') as { body: string }[])[0].body, /^Failed \(exit code 3\) after/)
  assert.deepEqual(notices(host), ['❌ Start DB'])

  const id = listed[0].scripts[0].saved!.id
  await worker.request('command.save', { ...SCRIPTS, id, name: 'Start DB', line: 'db start' })
  const again = await worker.request('script.restart', { key })
  assert.equal(plainCommands(host)[1], `( cd ${ROOT} && eval 'db start' )`)
  assert.deepEqual(again.sections[0].rows.map((one) => [one.title, one.count]), [['Start DB', 2]])
  await worker.request('script.stop', { key })
  assert.deepEqual((await worker.request('command.remove', { id })).sections[0].rows, [])
  assert.deepEqual([host.data().storage.commands, host.data().storage.pins], [[], []])
})

test('scripts are shared by the worktrees of a project, and run in the one they are started in', async () => {
  const host = twoWorktrees({}, { shellSyntax: 'posix' })
  const worker = await scanned(host)
  const { projects } = await worker.request('scripts.scan', {})
  const { buildId } = projects.find((project) => project.tool === 'shell')!.target
  const { sections } = await worker.request('command.save', { buildId, module: null, name: 'Start DB', line: 'db up' })
  assert.deepEqual((host.data().storage.commands as { build: string }[]).map((one) => one.build), ['shell:{git:shop}'])
  assert.deepEqual(sections.map((section) => section.rows.map((one) => [one.title, one.target.buildId])), sections.map((section) => [['Start DB', `shell:${section.path}`]]))
  const { key: _key, title: _title, command: _command, place: _place, count: _count, pinned: _pinned, ...input } = sections[1].rows[0]
  await worker.request('script.run', input)
  assert.deepEqual(plainCommands(host), [`( cd ${sections[1].path} && eval 'db up' )`])
})

test('a folder without a build has no scripts', async () => {
  ensureDir(`${CACHE}/no-build`)
  const worker = await scanned(workspaceHost('local', {}, `${CACHE}/no-build`))
  assert.deepEqual((await worker.request('scripts.scan', {})).projects, [])
})
