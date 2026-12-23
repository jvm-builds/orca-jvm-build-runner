// Agents and the plugin: the tools over the worker's local server, and the script Orca starts for each agent.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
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

// Gradle lists no build unless a test says so: the fixtures' wrappers are not Gradle.
const workspaceHost = (settings: Record<string, JsonValue> = { agentsRunTasks: true }, storage: Record<string, JsonValue> = {}) =>
  mockHost({
    storage,
    settings: { listGradleTasks: false, ...settings },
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
      'agent.launch': { terminalId: 'term-agent' },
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
  writeFileSync(/[^\s'">]+\/runs\/[a-z0-9]+/.exec(commands(host).at(-1) ?? '')![0], `${exitCode}\n`)
}

type Answer = { result?: { tools?: { name: string }[]; content?: { text: string }[]; isError?: boolean; instructions?: string }; error?: { code: number } }

/** What the plugin answered, once it answered all of it. */
type Reply = { status: number; text: () => Promise<string>; json: () => Promise<unknown> }

/**
 * Posts to the plugin with node:http, as the agents' bridge does. Not with fetch: it refuses ports such as 6665, which
 * Windows can give the plugin's server when its random ports start at 1025.
 */
const post = (body: unknown, token?: string): Promise<Reply> => {
  const endpoint = JSON.parse(readFileSync(ENDPOINT, 'utf8')) as { port: number; token: string }
  const sent = JSON.stringify(body)
  const headers = { authorization: `Bearer ${token ?? endpoint.token}`, 'content-type': 'application/json', 'content-length': new TextEncoder().encode(sent).length }
  return new Promise((resolve, reject) => {
    const call = request({ host: '127.0.0.1', port: endpoint.port, method: 'POST', path: '/', headers }, (response) => {
      let text = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => (text += chunk))
      response.on('error', reject)
      response.on('end', () => resolve({ status: response.statusCode ?? 0, text: async () => text, json: async () => JSON.parse(text) as unknown }))
    })
    call.on('error', reject)
    call.end(sent)
  })
}
const ask = async (method: string, params: object = {}, cwd = `${ROOT}/shop/app`): Promise<Answer> =>
  (await post({ cwd, message: { jsonrpc: '2.0', id: 1, method, params } })).json() as Promise<Answer>
const call = async (name: string, args: Record<string, string> = {}, cwd?: string) => {
  const { result } = await ask('tools/call', { name, arguments: args }, cwd)
  return { text: result?.content?.[0].text ?? '', failed: result?.isError ?? false }
}

test('on by default', async () => {
  await mount(workspaceHost({}))
  assert.equal((await ask('tools/list')).result?.tools?.length, 6)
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
  assert.deepEqual((await ask('tools/list')).result?.tools?.map((tool) => tool.name), ['list_tasks', 'run_task', 'restart_task', 'stop_task', 'task_output', 'task_status'])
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

test('a failed run: the agent reads the failed tests and compile errors first, and the row counts the tests', async () => {
  const reports = `${ROOT}/shop/app/build/test-results/test`
  const host = workspaceHost()
  host.respond('terminal.read', {
    lines: ['> Task :app:compileJava', `${ROOT}/shop/app/src/main/java/shop/Order.java:12: error: cannot find symbol`, ...Array.from({ length: 40 }, (_, i) => `line ${i}`), '* What went wrong:', "Execution failed for task ':app:test'.", '* Try:', 'BUILD FAILED'],
    truncated: false
  })
  const worker = await mount(host)
  try {
    const answer = call('run_task', { task: ':app:test', build: 'shop' })
    while (commands(host).length === 0) await sleep(10)
    mkdirSync(reports, { recursive: true })
    writeFileSync(`${reports}/TEST-shop.PriceTest.xml`, '<testsuite><testcase name="total()" classname="shop.PriceTest"/><testcase name="discount()" classname="shop.PriceTest"><failure message="expected: &lt;90&gt; but was: &lt;100&gt;">org.opentest4j.AssertionFailedError\n\tat shop.Price.discount(Price.java:9)\n\tat org.junit.Assert.fail(Assert.java:1)</failure></testcase></testsuite>')
    await endRun(host, 1)
    await answer
    await sleep(1100)
    const { text } = await call('task_status', { task: ':app:test' })
    assert.match(text, /Failed tests \(1 passed, 1 failed\):\n- PriceTest\.discount\(\)\n {4}expected: <90> but was: <100>\n {4}at shop\.Price\.discount\(Price\.java:9\)\n/)
    assert.match(text, /Compile errors:\n- .*Order\.java:12: cannot find symbol/)
    assert.match(text, /What went wrong:\nExecution failed for task ':app:test'\./)
    assert.ok(!text.includes('line 9\n'), 'only the last 30 lines')
    assert.ok(text.includes('line 39'))
    assert.match(text, /propose a fix, and change code only once they agree/)
    assert.deepEqual((await worker.request('runner.state')).runs.map((run) => run.tests), [{ passed: 1, failed: 1, skipped: 0 }])
  } finally {
    rmSync(`${ROOT}/shop/app`, { force: true, recursive: true })
  }
})

test('only through the plugin: agents are told, their shell calls refused, and their runs close their terminal', async () => {
  const off = workspaceHost()
  const offWorker = await mount(off)
  assert.ok(!(await ask('initialize')).result?.instructions?.includes('not in your shell'))
  const shellCall = (command: string, worker = offWorker) => worker.hooks.fire('agent.tool.before', { agent: 'claude', workspaceId: 'ws-1', tool: 'Bash', input: { command } })
  // Off, the default: as before.
  assert.equal((await shellCall('cd shop && ./gradlew :app:test')).kind, 'continue')

  const host = workspaceHost({ agentsRunTasks: true, agentsOnlyThroughPlugin: true })
  host.respond('terminal.read', { lines: [...Array.from({ length: 150 }, (_, i) => `line ${i}`), 'BUILD SUCCESSFUL'], truncated: false })
  const worker = await mount(host)
  assert.match((await ask('initialize')).result?.instructions ?? '', /not in your shell/)

  const refused = await shellCall('cd shop && ./gradlew :app:test --tests "*PriceTest" 2>&1 | tail -30', worker)
  assert.equal(refused.kind, 'deny')
  assert.match(refused.kind === 'deny' ? refused.reason : '', /Call run_task with \{"task":":app:test --tests \*PriceTest","build":"shop"\} instead\. .*task_output searches/)
  // What the shell does more, a build the plugin does not run the same, another tool: left to the shell.
  for (const command of ['cd shop && JAVA_OPTS=-Xmx1g ./gradlew :app:test', 'cd shop && ./gradlew :app:test && git status', './gradlew -p elsewhere build', 'ls -la']) {
    assert.equal((await shellCall(command, worker)).kind, 'continue', command)
  }
  assert.equal((await worker.hooks.fire('agent.tool.before', { agent: 'claude', workspaceId: 'ws-1', tool: 'Read', input: { file_path: 'x' } })).kind, 'continue')

  const answer = call('run_task', { task: ':app:test', build: 'shop' })
  await endRun(host, 0)
  await answer
  while (host.callsOf('terminal.close').length === 0) await sleep(10)
  const [run] = (await worker.request('runner.state')).runs
  assert.equal(run.closed, true)
  // Its output was kept: the answer and task_output still read it.
  // A run that succeeded gives a short end: 10 lines, and where the rest is.
  assert.match((await call('task_status', { task: ':app:test' })).text, /succeeded[^\n]*\nCommand: [^\n]*\n\nEnd of the output:\n(line \d+\n){9}BUILD SUCCESSFUL\n\ntask_output reads the rest of its output\.$/)
  assert.match((await call('task_output', { task: ':app:test', search: 'line 1[0-2]$' })).text, /^3 matching lines of 151:\n9: line 8\n[\s\S]*13: line 12\n14: line 13\n15: line 14$/)
  assert.match((await call('task_output', { task: ':app:test', from: '1', lines: '2' })).text, /^Lines 1 to 2 of 151:\n1: line 0\n2: line 1$/)
  // The row stays until it is dismissed.
  await sleep(1100)
  assert.equal((await worker.request('runner.state')).runs.length, 1)
  assert.deepEqual((await worker.request('script.dismiss', { key: run.key })).runs, [])
  assert.match((await call('task_output', { task: ':app:test' })).text, /was not run here/)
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

test('ask an agent to fix a failed run of the person: a new agent there, with what failed, that waits for a go', async () => {
  const host = workspaceHost({ agentsRunTasks: true, agentsFixWith: 'codex' })
  host.respond('terminal.read', { lines: ['> Task :app:compileJava FAILED', `${ROOT}/shop/app/src/main/java/shop/Order.java:12: error: cannot find symbol`, 'BUILD FAILED'], truncated: false })
  const worker = await mount(host)
  await worker.request('scripts.scan', {})
  await call('list_tasks')
  await worker.request('script.run', CLICK)
  const key = `${SHOP}|:app::build`
  // Not while it runs.
  await worker.request('script.fix', { key })
  assert.equal(host.callsOf('agent.launch').length, 0)
  await endRun(host, 1)
  await sleep(1100)
  await worker.request('script.fix', { key })
  const [launch] = host.callsOf('agent.launch') as { workspaceId: string; agent: string; prompt: string }[]
  assert.deepEqual([launch.workspaceId, launch.agent], ['ws-1', 'codex'])
  assert.match(launch.prompt, /^The Gradle run ":app:build" failed \(exit code 1\), in the build at .*shop\.\n\nCompile errors:\n- .*Order\.java:12: cannot find symbol/)
  assert.match(launch.prompt, /wait for my go before you change any code\.$/)
  // Its name, never its command line: that can hold the values of its run options.
  assert.ok(!launch.prompt.includes('gradlew'))
  assert.deepEqual(host.callsOf('terminal.focus').at(-1), { terminalId: 'term-agent' })
})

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

test('notifications as before: a run of an agent that ends is told once, also when its terminal closes by itself', async () => {
  const host = workspaceHost({ agentsRunTasks: true, agentsOnlyThroughPlugin: true })
  const worker = await mount(host)
  const answer = call('run_task', { task: ':app:test', build: 'shop' })
  await endRun(host, 1)
  await answer
  while (closed(host) === 0) await sleep(10)
  // A few more checks of the runs: closing its terminal is neither a stop nor a second end.
  await sleep(1500)
  assert.deepEqual(notices(host), ['❌ :app:test'])
  assert.equal((await worker.request('runner.state')).runs[0].closed, true)
})

test('notifications of what keeps running: none when an agent stops it, as for any run it stops', async () => {
  const host = workspaceHost()
  const worker = await mount(host)
  await worker.request('hooks.save', { key: `${SHOP}|:app::bootRun`, before: '', after: '', always: false, keepsRunning: true })
  assert.match((await call('run_task', { task: ':app:bootRun', build: 'shop' })).text, /It keeps running until it is stopped/)
  assert.match((await call('restart_task', { task: ':app:bootRun' })).text, /^Restarted\. .*It keeps running until it is stopped/)
  assert.match((await call('stop_task', { task: ':app:bootRun' })).text, /was stopped, and its terminal closed/)
  await sleep(1100)
  assert.deepEqual(notices(host), [])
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

test('the values of run options never reach an agent, also once the worker started again and the options changed', async () => {
  const key = `${SHOP}|:app::build`
  const env = [1, 2, 3].map((n) => ({ name: `DB_PASSWORD_${n}`, value: `hush-${'x'.repeat(48)}-${n}` }))
  const before = workspaceHost()
  const worker = await mount(before)
  await worker.request('scripts.scan', {})
  await call('list_tasks')
  await worker.request('hooks.save', { key, before: '', after: '', always: false, env, jvm: '-Dtoken=hush' })
  await worker.request('script.run', CLICK)
  const typed = commands(before)[0]
  assert.match(typed, /hush/)
  const lines = [...typed.match(/.{1,80}/g)!, '> Task :app:build', 'BUILD SUCCESSFUL']
  before.respond('terminal.read', { lines, truncated: false })
  const read = async () => [(await call('task_status', { task: ':app:build' })).text, (await call('task_output', { task: ':app:build' })).text]
  for (const text of await read()) {
    assert.match(text, /> Task :app:build\n/)
    assert.ok(!text.includes('hush'), text)
  }
  const [run] = (await worker.request('runner.state')).runs
  assert.equal(run.withOptions, true)
  assert.ok(!JSON.stringify(run).includes('hush'))

  // Orca restarted, and the options were cleared since.
  const after = workspaceHost({ agentsRunTasks: true }, { runs: [run as unknown as JsonValue] })
  after.respond('terminal.read', { lines, truncated: false })
  await mount(after)
  for (const text of await read()) {
    assert.match(text, /could not be told apart from the line typed in its terminal/)
    assert.ok(!text.includes('hush'), text)
  }
})

test('a task that a click is starting right now: the agent gets that run', async () => {
  const host = workspaceHost()
  const worker = await mount(host)
  await worker.request('scripts.scan', {})
  await call('list_tasks')
  let open = () => {}
  host.respond('terminal.create', () => new Promise((resolve) => (open = () => resolve({ terminalId: 'term-9' }))) as never)
  const click = worker.request('script.run', CLICK)
  while (commands(host).length === 0) await sleep(5)
  const asked = call('run_task', { task: ':app:build', build: 'shop' })
  await sleep(100)
  open()
  await click
  const { text, failed } = await asked
  assert.equal(failed, false, text)
  assert.match(text, /^It was running already, so it was not started again/)
  assert.equal(commands(host).length, 1)
})

test('a terminal that is closed while it is read: the output that was kept is given', async () => {
  const host = workspaceHost({ agentsRunTasks: true, agentsOnlyThroughPlugin: true })
  const worker = await mount(host)
  const answer = call('run_task', { task: ':app:test', build: 'shop' })
  await endRun(host, 1)
  await answer
  while (closed(host) === 0) await sleep(10)
  host.respond('terminal.read', () => {
    throw new Error('gone')
  })
  assert.match((await call('task_output', { task: ':app:test' })).text, /expected 90 but got 100/)
  assert.equal((await worker.request('runner.state')).runs[0].closed, true)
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
  const list = `${CACHE}/tasks/${createHash('sha256').update(build).digest('hex').slice(0, 32)}.json`
  writeFileSync(list, JSON.stringify({ version: 1, build, fingerprint: 'x', contentHash: 'x', listedAt: 1, tasks }))
  try {
    assert.match((await call('run_task', { task: ':app:seedDBs', build: 'shop' })).text, /Nothing was started.*The closest are:\n- .*seedDB/s)
    assert.deepEqual(commands(host), [])
  } finally {
    // The tests after this one run the tasks it does not list.
    rmSync(list, { force: true })
  }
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

/** The lines of a streamed answer: progress messages, then the answer. */
const linesOf = async (response: Reply): Promise<(Answer & { method?: string; params?: { progressToken?: string; progress?: number; message?: string } })[]> =>
  (await response.text()).split('\n').filter(Boolean).map((line) => JSON.parse(line) as Answer)

test('Claude Code is told after a short wait that a run still runs, and task_status waits for its end', async () => {
  const host = workspaceHost()
  await mount(host)
  const started = { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'run_task', arguments: { task: ':app:test', build: 'shop' }, _meta: { progressToken: 'p4' } } }
  // A server never ends: starting one answers after the short wait, even to Claude Code.
  const first = await linesOf(await post({ cwd: `${ROOT}/shop/app`, client: 'claude-code', message: started }))
  assert.match(first.at(-1)?.result?.content?.[0].text ?? '', /^":app:test" is still running .*Use task_status to wait for its end, unless it keeps running by design/)
  const message = { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'task_status', arguments: { task: ':app:test' }, _meta: { progressToken: 'p5' } } }
  const answer = post({ cwd: `${ROOT}/shop/app`, client: 'claude-code', message })
  // Past the wait of these tests, which other agents get.
  await sleep(1500)
  await endRun(host, 1)
  const lines = await linesOf(await answer)
  const progress = lines.filter((line) => line.method === 'notifications/progress')
  assert.ok(progress.length > 0)
  assert.equal(progress[0].params?.progressToken, 'p5')
  assert.match(progress[0].params?.message ?? '', /":app:test" is still running after/)
  assert.match(lines.at(-1)?.result?.content?.[0].text ?? '', /^":app:test" failed \(exit code 1\)/)
})

test('what keeps running is not waited for: marked so by the person, or started in the background', async () => {
  const host = workspaceHost()
  const worker = await mount(host)
  const state = await worker.request('hooks.save', { key: `${SHOP}|:app::test`, before: '', after: '', always: false, keepsRunning: true })
  assert.deepEqual(state.hooks, [{ key: `${SHOP}|:app::test`, before: '', after: '', always: false, keepsRunning: true }])
  const send = async (id: number, name: string, args: Record<string, string | boolean>) => {
    const message = { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args, _meta: { progressToken: `p${id}` } } }
    const answer = post({ cwd: `${ROOT}/shop/app`, client: 'claude-code', message }).then(linesOf)
    // Claude Code would wait for hours for one that does not keep running.
    const lines = await Promise.race([answer, sleep(5000).then(() => [])])
    return lines.at(-1)?.result?.content?.[0].text ?? 'no answer within 5 s'
  }
  const lasting = /is still running .*It keeps running until it is stopped, such as a server, so nobody waits for its end: go on\. task_output reads its output, stop_task ends it\./
  assert.match(await send(8, 'run_task', { task: ':app:test', build: 'shop' }), lasting)
  assert.match(await send(9, 'task_status', { task: ':app:test' }), lasting)
  // Not marked: a server the agent knows, or a build the person asked not to wait for. Its end is then waited for.
  const background = /is still running .*It runs in the background, so nobody waits for its end: go on\. Unless it keeps running by design, such as a server, call task_status when you need its result, and before you say it works: task_status waits for its end\./
  assert.match(await send(10, 'run_task', { task: ':app:build', build: 'shop', background: true }), background)
  const message = { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'task_status', arguments: { task: ':app:build' }, _meta: { progressToken: 'p11' } } }
  const status = post({ cwd: `${ROOT}/shop/app`, client: 'claude-code', message })
  // Past the wait of these tests: an answer before the end would be a bug.
  await sleep(1500)
  await endRun(host, 1)
  assert.match((await linesOf(await status)).at(-1)?.result?.content?.[0].text ?? '', /^":app:build" failed \(exit code 1\)/)
})

test('other agents are told it still runs', async () => {
  const host = workspaceHost()
  await mount(host)
  const message = { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'run_task', arguments: { task: ':app:test', build: 'shop' }, _meta: { progressToken: 'p5' } } }
  const lines = await linesOf(await post({ cwd: `${ROOT}/shop/app`, client: 'codex-mcp-client', message }))
  assert.match(lines.at(-1)?.result?.content?.[0].text ?? '', /still running .*Use task_status/)
})

test('the MCP server of the manifest passes progress on as it comes, and gives up a call the agent cancelled', async () => {
  const host = workspaceHost()
  await mount(host)
  const manifest = JSON.parse(readFileSync(file('../orca-plugin.json'), 'utf8')) as { contributes: { mcpServers: { command: string; args: string[] }[] } }
  const [{ command, args }] = manifest.contributes.mcpServers
  const child = spawn(command, args, { cwd: `${ROOT}/shop`, env: { ...process.env, ...HOMES }, windowsHide: true })
  try {
    let said = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk) => (said += String(chunk)))
    const lines = () => said.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Answer & { id?: number; method?: string })
    const until = async (done: () => boolean) => {
      for (const end = Date.now() + 10_000; !done() && Date.now() < end; ) await sleep(20)
      assert.ok(done())
    }
    const write = (message: object) => child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
    write({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code', version: '9' }, capabilities: {} } })
    await until(() => lines().some((line) => line.id === 1))
    write({ id: 2, method: 'tools/call', params: { name: 'run_task', arguments: { task: ':app:test', build: 'shop' }, _meta: { progressToken: 'p2' } } })
    // Progress comes before the answer, while the run goes on.
    await until(() => lines().some((line) => line.method === 'notifications/progress'))
    assert.ok(!lines().some((line) => line.id === 2))
    write({ method: 'notifications/cancelled', params: { requestId: 2, reason: 'the person stopped it' } })
    await endRun(host, 0)
    await sleep(1500)
    assert.ok(!lines().some((line) => line.id === 2))
  } finally {
    child.kill()
  }
})

/** The home folder of a Gradle that does nothing but print these lines. */
const fakeGradle = (...lines: string[]): string => {
  const home = `${CACHE}/gradle-lists`
  ensureDir(`${home}/bin`)
  writeFileSync(`${home}/bin/gradle`, `#!/bin/sh\n${lines.map((line) => `echo '${line}'\n`).join('')}`, { mode: 0o755 })
  writeFileSync(`${home}/bin/gradle.bat`, lines.map((line) => `@echo ${line}\r\n`).join(''))
  return home
}

test('a task of a shared script: the agent is told how to run it in one module', async () => {
  await mount(workspaceHost())
  const { text } = await call('list_tasks', { query: 'deploy staging app' })
  assert.match(text, /^- deployToStaging/)
  assert.match(text, /deployToStaging has no module here: Gradle runs it in every module that has it\. For one module, run it by its path, such as :app:deployToStaging\./)
  assert.match(text, /Gradle has not listed all tasks yet/)
})

test('an agent that asks for the tasks has Gradle list a build it never listed, and waits for it', async () => {
  rmSync(`${CACHE}/tasks`, { recursive: true, force: true })
  const gradle = fakeGradle('Deploy tasks', '------------', 'app:deployToStaging - Copies the app to staging', 'app:test')
  const host = workspaceHost({ agentsRunTasks: true, listGradleTasks: true, gradleDistribution: 'local', gradleLocalPath: gradle })
  await mount(host)
  try {
    // The three builds of the worktree are listed alike. Claude Code waits as long as it takes; asking the shell for
    // its variables first can take seconds.
    const ask = async () => {
      const message = { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'list_tasks', arguments: { query: 'deploy staging app' } } }
      return (((await (await post({ cwd: `${ROOT}/shop/app`, client: 'claude-code', message })).json()) as Answer).result?.content?.[0].text ?? '')
    }
    const text = await ask()
    assert.match(text, /^Gradle first listed every task of shop, stray, tools, in .+: tell the person why it took a while\.\n\n- :app:deployToStaging - Copies the app to staging \[build: shop\]/)
    assert.ok(!/has no module here|not listed all tasks/.test(text), text)
    assert.deepEqual(host.callsOf('notifications.show'), [{ title: '📋 shop, stray, tools', body: 'An agent asked for the tasks: Gradle lists them all first, which can take a minute' }])
    // Listed once: the next question waits for nothing, and nobody is told again.
    const again = Date.now()
    assert.match(await ask(), /^- :app:deployToStaging/)
    assert.ok(Date.now() - again < 2000)
    assert.equal(host.callsOf('notifications.show').length, 1)
  } finally {
    rmSync(`${CACHE}/tasks`, { recursive: true, force: true })
  }
})

test('the star of a line an agent typed saves it as a command, pinned; the same line twice is one command', async () => {
  const host = workspaceHost()
  const worker = await mount(host)
  const keep = async () => {
    await call('run_task', { task: ':app:clean :app:test --tests PriceTest', build: 'shop' })
    const [run] = (await worker.request('runner.state')).runs
    assert.equal(run.line, ':app:clean :app:test --tests PriceTest')
    const state = await worker.request('script.keep', { key: run.key })
    const [kept] = state.runs
    assert.equal(kept.id, run.id, 'the same run, now of the saved command')
    assert.match(kept.script, /^@/)
    assert.ok(state.pins.some((pin) => pin.endsWith(`::${kept.script}`)), 'pinned')
    return kept.script
  }
  const first = await keep()
  // Saved, an agent finds it by its name: the line.
  assert.match((await call('list_tasks', { query: 'clean test PriceTest' })).text, /^- :app:clean :app:test --tests PriceTest \(saved command: /)
  // The same line again, typed anew: its star finds the command it already is.
  assert.equal(await keep(), first)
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

const runningShown = (worker: { posts: readonly { event: string; payload?: unknown }[] }) =>
  worker.posts.filter((post) => post.event === 'panel.show' && (post.payload as { tab: string }).tab === 'running').length

test('with the setting on, an agent of the worktree the person is in shows the Running tab; the person does not', async () => {
  const host = workspaceHost({ agentsRunTasks: true, agentsShowRunning: true })
  host.respond('workspace.readContext', { workspaceId: 'ws-1', branch: 'main', displayName: 'demo', terminals: [] })
  const worker = await mount(host)
  await call('run_task', { task: ':app:test', build: 'shop', background: 'true' })
  assert.equal(runningShown(worker), 1)
  // Already running: nothing new started.
  await call('run_task', { task: ':app:test', build: 'shop', background: 'true' })
  assert.equal(runningShown(worker), 1)
  await call('restart_task', { task: ':app:test', background: 'true' })
  assert.equal(runningShown(worker), 2)
  await worker.request('script.run', CLICK)
  await worker.request('script.restart', { key: `${SHOP}|:app::build` })
  assert.equal(runningShown(worker), 2)
})

test('the Running tab stays as it is for an agent of another worktree', async () => {
  // The person is in ws-2, the agent in ws-1.
  const worker = await mount(workspaceHost({ agentsRunTasks: true, agentsShowRunning: true }))
  await call('run_task', { task: ':app:test', build: 'shop', background: 'true' })
  assert.equal(runningShown(worker), 0)
})

test('the Running tab stays as it is with the setting off, its default', async () => {
  const host = workspaceHost()
  host.respond('workspace.readContext', { workspaceId: 'ws-1', branch: 'main', displayName: 'demo', terminals: [] })
  const worker = await mount(host)
  await call('run_task', { task: ':app:test', build: 'shop', background: 'true' })
  assert.equal(runningShown(worker), 0)
})
