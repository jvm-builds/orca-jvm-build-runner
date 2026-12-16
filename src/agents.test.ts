// Agents and the plugin: the tools over the worker's local server, and the script Orca starts for each agent.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import type { JsonValue } from 'orca'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { ensureDir } from './services/cache-dir'
import * as main from './worker'

/** A `node` that a version manager provides needs the real home folder. */
const HOMES = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
const CACHE = `${tmpdir().replace(/\\/g, '/')}/orca-jvm-build-runner-agents-${Date.now().toString(36)}`
process.env.JVM_BUILD_RUNNER_DIR = CACHE
process.env.GRADLE_USER_HOME = `${CACHE}/gradle-home`
process.env.USERPROFILE = process.env.HOME = `${CACHE}/home`

const file = (name: string): string => decodeURIComponent(new URL(name, import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1')
/** Three builds: shop with its modules app and lib, tools with cli, and stray. */
const ROOT = file('./fixtures/gradle')
const MAVEN = file('./fixtures/maven')
const SHOP = `gradle:${ROOT}/shop`
const ENDPOINT = `${CACHE}/agent/endpoint.json`

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const workspaceHost = (settings: Record<string, JsonValue> = { agentsRunTasks: true }, storage: Record<string, JsonValue> = {}) =>
  mockHost({
    storage,
    settings,
    results: {
      // The person is in another worktree than the agent.
      'workspace.readContext': { workspaceId: 'ws-2', branch: 'main', displayName: 'other', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'ws-1', kind: 'worktree', name: 'demo', path: ROOT, branch: 'main', hostId: 'local' },
          { id: 'ws-2', kind: 'worktree', name: 'other', path: CACHE, branch: 'main', hostId: 'local' },
          { id: 'ws-3', kind: 'worktree', name: 'store', path: MAVEN, branch: 'main', hostId: 'local' }
        ],
        truncated: false
      },
      'terminal.create': { terminalId: 'term-9' },
      'terminal.list': { terminals: [{ id: 'term-9' }], truncated: false },
      'terminal.focus': { focused: true },
      'terminal.close': { closed: true },
      'terminal.read': { lines: ['> Task :app:test FAILED', 'expected 90 but got 100'], truncated: false },
      'notifications.show': { delivered: true },
      'statusBar.update': { ok: true }
    }
  })
type Host = ReturnType<typeof workspaceHost>

const mount = async (host: Host) => {
  rmSync(ENDPOINT, { force: true })
  const worker = await mountWorker({ default: main.activateWith(async () => undefined, 700), deactivate: main.deactivate }, { host })
  while (!existsSync(ENDPOINT)) await sleep(10)
  return worker
}

const commands = (host: Host) => (host.callsOf('terminal.create') as { command: string }[]).map((call) => call.command)
/** Ends the newest run the way a shell does, once it was started. */
const endRun = async (host: Host, exitCode: number) => {
  while (commands(host).length === 0) await sleep(10)
  writeFileSync(/[\w:/.-]+\/runs\/[a-z0-9]+/.exec(commands(host).at(-1) ?? '')![0], `${exitCode}\n`)
}

type Answer = { result?: { tools?: { name: string }[]; content?: { text: string }[]; isError?: boolean; instructions?: string }; error?: { code: number } }

const post = (body: unknown, token?: string) => {
  const endpoint = JSON.parse(readFileSync(ENDPOINT, 'utf8')) as { port: number; token: string }
  return fetch(`http://127.0.0.1:${endpoint.port}/`, { method: 'POST', headers: { authorization: `Bearer ${token ?? endpoint.token}` }, body: JSON.stringify(body) })
}
const ask = async (method: string, params: object = {}, cwd = `${ROOT}/shop/app`): Promise<Answer> =>
  (await post({ cwd, message: { jsonrpc: '2.0', id: 1, method, params } })).json() as Promise<Answer>
const call = async (name: string, args: Record<string, string> = {}, cwd?: string) => {
  const { result } = await ask('tools/call', { name, arguments: args }, cwd)
  return { text: result?.content?.[0].text ?? '', failed: result?.isError ?? false }
}

test('on by default', async () => {
  await mount(workspaceHost({}))
  assert.equal((await ask('tools/list')).result?.tools?.length, 5)
  assert.match((await call('list_tasks')).text, /\d+ more, \d+ in all/)
})

test('turned off: no tools, and nothing starts', async () => {
  const host = workspaceHost({ agentsRunTasks: false })
  await mount(host)
  assert.deepEqual((await ask('tools/list')).result?.tools, [])
  assert.equal((await ask('initialize')).result?.instructions, undefined)
  const { text, failed } = await call('run_task', { task: ':app:test' })
  assert.match(text, /Let agents run tasks/)
  assert.equal(failed, true)
  assert.deepEqual(commands(host), [])
})

test('only who has the token is answered', async () => {
  await mount(workspaceHost())
  assert.equal((await post({ cwd: ROOT, message: { id: 1, method: 'tools/list' } }, 'guess')).status, 401)
})

test('speaks MCP: says hello, lists the tools, and takes no notice of notifications', async () => {
  await mount(workspaceHost())
  assert.match((await ask('initialize', { protocolVersion: '2025-03-26' })).result?.instructions ?? '', /saved under a name/)
  assert.deepEqual((await ask('tools/list')).result?.tools?.map((tool) => tool.name), ['list_tasks', 'run_task', 'restart_task', 'stop_task', 'task_status'])
  assert.equal((await ask('resources/list')).error?.code, -32601)
  assert.equal(await (await post({ cwd: ROOT, message: { method: 'notifications/initialized' } })).text(), '')
})

test('runs a task in the worktree of the agent, and answers with how it ended; the person stays where they are', async () => {
  const host = workspaceHost()
  const worker = await mount(host)
  const answer = call('run_task', { task: 'app:test', build: 'shop' })
  await endRun(host, 1)
  // The exit file is looked for once a second: past the wait of these tests.
  assert.match((await answer).text, /^":app:test" (is still running|failed)/)
  await sleep(1100)
  const { text } = await call('task_status', { task: ':app:test' })
  assert.match(text, /^":app:test" failed \(exit code 1\) after/)
  assert.match(text, /End of the output:\n> Task :app:test FAILED\nexpected 90 but got 100$/)
  assert.deepEqual((host.callsOf('terminal.create') as { workspaceId: string }[]).map((one) => one.workspaceId), ['ws-1'])
  assert.equal(host.callsOf('terminal.focus').length, 0)
  // It is the run a click on that row would have started.
  assert.deepEqual((await worker.request('runner.state')).runs.map((run) => run.key), [`${SHOP}|:app::test`])
  assert.deepEqual(worker.refusals, [])
})

test('one that goes on: says so, and is not started twice', async () => {
  const host = workspaceHost()
  await mount(host)
  assert.match((await call('run_task', { task: ':app:bootRun', build: 'shop' })).text, /still running after .* Use task_status/)
  assert.match((await call('run_task', { task: ':app:bootRun', build: 'shop' })).text, /^It was running already, so it was not started again/)
  assert.equal(commands(host).length, 1)
  assert.match((await call('task_status')).text, /^- "?.*bootRun"? is still running/)
})

const notices = (host: Host) => (host.callsOf('notifications.show') as { title: string }[]).map((one) => one.title)
const closed = (host: Host) => host.callsOf('terminal.close').length
/** The run of a click in the panel. */
const CLICK = { workspaceId: 'ws-1', projectPath: `${SHOP}|:app`, projectName: ':app', tool: 'gradle' as const, target: { buildId: SHOP, module: 'app' }, script: 'build' }

test('a run of the person: an agent can restart it, which they are told, but never stop it', async () => {
  const host = workspaceHost()
  const worker = await mount(host)
  await worker.request('scripts.scan', {})
  await call('list_tasks')
  await worker.request('script.run', CLICK)
  assert.match((await call('task_status')).text, /":app:build" is still running .* Started by the person\./)
  assert.match((await call('stop_task', { task: ':app:build' })).text, /was not stopped: the person started it/)
  assert.equal(closed(host), 0)

  assert.match((await call('restart_task', { task: ':app:build' })).text, /^Restarted\. ":app:build" is still running/)
  assert.deepEqual([commands(host).length, closed(host)], [2, 1])
  assert.deepEqual(notices(host), ['🔄 :app:build'])
  // Still theirs.
  assert.equal((await call('stop_task', { task: ':app:build' })).failed, true)
  assert.equal(closed(host), 1)
})

test('a run of an agent: it can restart and stop it, and nobody is told', async () => {
  const host = workspaceHost()
  const worker = await mount(host)
  await call('run_task', { task: ':app:build', build: 'shop' })
  await call('restart_task', { task: ':app:build' })
  assert.equal(commands(host).length, 2)
  assert.deepEqual(await call('stop_task', { task: ':app:build' }), { text: '":app:build" was stopped, and its terminal closed.', failed: false })
  assert.equal(closed(host), 2)
  assert.deepEqual((await worker.request('runner.state')).runs, [])
  assert.deepEqual(notices(host), [])
  assert.match((await call('stop_task', { task: ':app:build' })).text, /was not run here/)
  assert.match((await call('restart_task', { task: ':app:build' })).text, /was not run here/)
})

test('a run of an agent that the person restarts is theirs from then on', async () => {
  const host = workspaceHost()
  const worker = await mount(host)
  await call('run_task', { task: ':app:build', build: 'shop' })
  await worker.request('script.restart', { key: `${SHOP}|:app::build` })
  assert.equal((await call('stop_task', { task: ':app:build' })).failed, true)
})

test('two runs of one name: neither is stopped until the build is given', async () => {
  const host = workspaceHost()
  await mount(host)
  await call('run_task', { task: 'build', build: 'shop' })
  await call('run_task', { task: 'build', build: 'tools' })
  assert.match((await call('stop_task', { task: 'build' })).text, /Nothing was done: several runs/)
  assert.equal(closed(host), 0)
  assert.equal((await call('stop_task', { task: 'build', build: 'tools' })).failed, false)
  assert.match((await call('task_status')).text, /^- "build" is still running[^\n]*$/)
})

test('several tasks, in steps', async () => {
  const host = workspaceHost()
  await mount(host)
  await call('run_task', { task: ':app:clean && :app:build :lib:build -x test', build: 'shop' })
  assert.match(commands(host)[0], /gradlew :app:clean && .*gradlew :app:build :lib:build -x test/)
})

test('a saved command runs by its name, with what runs before and after it', async () => {
  const id = 'abcdefgh1'
  const host = workspaceHost({ agentsRunTasks: true }, {
    commands: [{ id, build: SHOP, name: 'Deploy shop and restart', line: ':app:build' }],
    hooks: [{ key: `${SHOP}::@${id}`, before: 'db up', after: 'server start', always: false }]
  })
  await mount(host)
  assert.match((await call('list_tasks', { query: 'deploy shop' })).text, /^- Deploy shop and restart \(saved command: gradlew :app:build\)/)
  await call('run_task', { task: 'deploy shop and restart' })
  assert.match(commands(host)[0], /db up.*gradlew :app:build/)
  assert.match(commands(host)[0], /server start/)
})

test('anything that is not a name starts nothing, and gets the closest names', async () => {
  const host = workspaceHost({ agentsRunTasks: true }, { commands: [{ id: 'abcdefgh1', build: SHOP, name: 'Deploy shop', line: ':app:build' }] })
  await mount(host)
  for (const task of ['deploy', 'deploy the shop', 'rm -rf build', ':app:test; whoami', 'echo hi && whoami', '']) {
    const { text, failed } = await call('run_task', { task, build: 'shop' })
    assert.equal(failed, true, task)
    if (task.startsWith('deploy')) assert.match(text, /Nothing was started.*The closest are:\n- Deploy shop/s)
  }
  assert.deepEqual(commands(host), [])
})

test('several builds have the task: the agent has to say which', async () => {
  const host = workspaceHost()
  await mount(host)
  assert.match((await call('run_task', { task: 'build' })).text, /several have "build".*one of: shop, stray, tools/)
  assert.deepEqual(commands(host), [])
  await call('run_task', { task: 'build', build: 'tools' })
  assert.equal(commands(host).length, 1)
})

test('once Gradle listed the tasks, a path it does not have is refused', async () => {
  const host = workspaceHost()
  await mount(host)
  ensureDir(`${CACHE}/tasks`)
  const build = SHOP
  const tasks = { '': [], app: [{ name: 'seedDB', group: 'database', description: '' }], lib: [] }
  writeFileSync(`${CACHE}/tasks/${createHash('sha256').update(build).digest('hex').slice(0, 32)}.json`, JSON.stringify({ version: 1, build, fingerprint: 'x', contentHash: 'x', listedAt: 1, tasks }))
  assert.match((await call('run_task', { task: ':app:seedDBs', build: 'shop' })).text, /Nothing was started.*The closest are:\n- .*seedDB/s)
  assert.deepEqual(commands(host), [])
})

test('a folder Orca does not list gets nothing', async () => {
  await mount(workspaceHost())
  assert.match((await call('list_tasks', {}, '/somewhere/else')).text, /in no workspace/)
})

test('the MCP server of the manifest passes messages on from the folder of the agent', async () => {
  await mount(workspaceHost())
  const manifest = JSON.parse(readFileSync(file('../orca-plugin.json'), 'utf8')) as { contributes: { mcpServers: { command: string; args: string[] }[] } }
  const [{ command, args }] = manifest.contributes.mcpServers
  const child = spawn(command, args, { cwd: `${ROOT}/shop`, env: { ...process.env, ...HOMES }, windowsHide: true })
  try {
    let said = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk) => (said += String(chunk)))
    child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
    child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'list_tasks', arguments: { query: 'cli' } } })}\n`)
    for (const until = Date.now() + 10_000; !said.includes('\n') && Date.now() < until; ) await sleep(20)
    const answer = JSON.parse(said) as Answer & { id: number }
    assert.equal(answer.id, 7)
    assert.match(answer.result?.content?.[0].text ?? '', /:cli:/)
  } finally {
    child.kill()
  }
})

test('a quoted word cannot bring a command of its own', async () => {
  for (const [shellSyntax, sign] of [['powershell', '&'], ['powershell', '\u2019'], ['posix', '\x03']]) {
    const host = workspaceHost({ agentsRunTasks: true, shellSyntax })
    await mount(host)
    const { text, failed } = await call('run_task', { task: `build "-Pa=1${sign}whoami"`, build: 'shop' })
    assert.equal(failed, true)
    assert.match(text, /cannot be used in a task/)
    assert.deepEqual(commands(host), [])
  }
})

test('a run of the person that ended: the agent that starts it again may stop it', async () => {
  const host = workspaceHost()
  const worker = await mount(host)
  await worker.request('scripts.scan', {})
  await call('list_tasks')
  await worker.request('script.run', CLICK)
  await endRun(host, 0)
  while ((await worker.request('runner.state')).runs[0].finishedAt === undefined) await sleep(20)
  await call('restart_task', { task: ':app:build' })
  assert.ok(!notices(host).some((title) => title.startsWith('🔄')))
  assert.equal((await call('stop_task', { task: ':app:build' })).failed, false)
})

test('a script runs by its name alone, and a build may have a command of the same name', async () => {
  const host = workspaceHost({ agentsRunTasks: true }, {
    commands: [
      { id: 'abcdefgh1', build: `shell:${ROOT}`, name: 'Kill server', line: 'server-kill.bat' },
      { id: 'abcdefgh2', build: `shell:${ROOT}`, name: 'Reset', line: 'db reset' },
      { id: 'abcdefgh3', build: SHOP, name: 'Reset', line: ':app:build' }
    ]
  })
  await mount(host)
  assert.match((await call('list_tasks', { query: 'kill the server' })).text, /^- Kill server \(script: server-kill\.bat\)/)
  for (const task of ['Kill server now', 'server-kill.bat', 'Kill server && whoami']) assert.equal((await call('run_task', { task })).failed, true, task)
  assert.match((await call('run_task', { task: 'reset' })).text, /several have "reset".*one of: shop, My scripts/)
  assert.deepEqual(commands(host), [])

  const { text } = await call('run_task', { task: 'kill server' })
  assert.match(text, /^"Kill server" is still running/)
  assert.match(text, /\nCommand: server-kill\.bat\n/)
  assert.match(commands(host)[0], /cd \S+ && eval server-kill\.bat \) \)$/)
  assert.equal((await call('stop_task', { task: 'kill server' })).failed, false)
  await call('run_task', { task: 'reset', build: 'My scripts' })
  assert.match(commands(host)[1], /eval 'db reset'/)
})

test('Maven: modules, goals, options and steps, and the build to choose when several have the task', async () => {
  const host = workspaceHost()
  await mount(host)
  const maven = (task: string, build = '') => call('run_task', { task, ...(build ? { build } : {}) }, MAVEN)
  assert.match((await call('list_tasks', { query: 'test app' }, MAVEN)).text, /^- -pl app -am test - Compiles, then runs the unit tests\. \[build: shop\]/)
  assert.match((await maven('test')).text, /several have "test".*both \(gradle\), both \(maven\), shop/)
  assert.equal((await maven('tets', 'shop')).failed, true)
  assert.deepEqual(commands(host), [])
  for (const task of ['-pl app -am test', './mvnw verify', '-pl app flyway:migrate', 'mvn clean install -DskipTests && -pl app spring-boot:run']) await maven(task, 'shop')
  assert.deepEqual(commands(host).map((command) => command.match(/\.\/mvnw .*(?= \)$)/)?.[0].replace(/echo 1 >\| \S+ && /, '')), [
    './mvnw -pl app -am test', './mvnw verify', './mvnw -pl app flyway:migrate', './mvnw clean install -DskipTests && ./mvnw -pl app spring-boot:run'
  ])
})
