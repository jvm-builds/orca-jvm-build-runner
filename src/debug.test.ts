// The debugger through the worker, as far as it goes without a JVM: what is saved, and what is refused.
import { createServer } from 'node:http'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { ensureDir } from './services/cache-dir'
import * as main from './worker'

const CACHE = `${tmpdir().replace(/\\/g, '/')}/orca-jvm-debug-test-${Date.now().toString(36)}`
process.env.JVM_BUILD_RUNNER_DIR = `${CACHE}/cache`
const SHOP = 'src/main/java/com/example/shop/OrderService.java'

/** Two worktrees of one project, with the same file. */
const roots = ['one', 'two'].map((name) => `${CACHE}/${name}`)
for (const root of roots) {
  ensureDir(`${root}/src/main/java/com/example/shop`)
  ensureDir(`${root}/lib/com/example/lib`)
  writeFileSync(`${root}/${SHOP}`, 'package com.example.shop;\n\nclass OrderService {\n}\n')
  for (const dir of ['src/main/java/com/example/shop', 'lib/com/example/lib']) writeFileSync(`${root}/${dir}/Util.java`, 'class Util {}\n')
}

const mounted = async () => {
  let at = 0
  const opened: string[] = []
  const host = mockHost({
    results: {
      'workspace.readContext': () => ({ workspaceId: `ws-${at}`, branch: 'main', displayName: `w${at}`, terminals: [] }),
      'workspace.list': { workspaces: roots.map((path, i) => ({ id: `ws-${i}`, kind: 'worktree', name: `w${i}`, path, branch: 'main', hostId: 'local', project: 'shop', projectId: 'p1' })), truncated: false },
      'statusBar.update': { ok: true }
    }
  })
  const plugin = { default: main.activateWith(async () => undefined, undefined, async (root, path, line) => void opened.push(`${root}/${path}:${line}`)), deactivate: main.deactivate }
  return { worker: await mountWorker(plugin, { host }), opened, goTo: (next: number) => (at = next) }
}

test('a breakpoint is typed by its class, and belongs to its worktree', async () => {
  const { worker, opened, goTo } = await mounted()
  const { breakpoints } = await worker.request('debug.breakpoint.add', { text: 'OrderService:3' })
  assert.deepEqual(breakpoints.map(({ id: _id, ...one }) => one), [{ path: SHOP, line: 3, type: 'com.example.shop.OrderService', on: true, pause: 'thread' }])
  const [{ id }] = breakpoints
  const changed = await worker.request('debug.breakpoint.set', { id, on: false, pause: 'all' })
  assert.deepEqual([changed.breakpoints[0].on, changed.breakpoints[0].pause], [false, 'all'])
  // Typed again, it is turned on again.
  assert.deepEqual((await worker.request('debug.breakpoint.add', { text: `${SHOP}:3` })).breakpoints.map((one) => [one.id, one.on]), [[id, true]])
  await worker.request('debug.breakpoint.open', { id })
  assert.deepEqual(opened, [`${roots[0]}/${SHOP}:3`])
  goTo(1)
  assert.deepEqual((await worker.request('debug.state')).breakpoints, [])
  goTo(0)
  assert.deepEqual((await worker.request('debug.breakpoint.remove', { id })).breakpoints, [])
})

test('says why a breakpoint cannot be added', async () => {
  const { worker } = await mounted()
  const refused = (text: string, why: RegExp) => assert.rejects(worker.request('debug.breakpoint.add', { text }), why)
  await refused('OrderService', /a class and a line/)
  await refused('Missing:3', /There is no Missing.java/)
  await refused('OrderService:99', /has no line 99/)
  await refused('Util:1', /2 files have that name/)
  assert.deepEqual((await worker.request('debug.breakpoint.add', { text: 'lib/Util:1' })).breakpoints.map((one) => one.path), ['lib/com/example/lib/Util.java'])
  assert.deepEqual((await worker.request('debug.files', { text: 'order' })).paths, [SHOP])
})

test('connections are shared by the worktrees of a project', async () => {
  const { worker, goTo } = await mounted()
  await assert.rejects(worker.request('debug.connection.save', { name: 'x', port: '70000' }), /from 1 to 65535/)
  const { connections } = await worker.request('debug.connection.save', { name: ' Tomcat ', port: 'localhost:8000' })
  assert.deepEqual(connections.map(({ name, port }) => [name, port]), [['Tomcat', 8000]])
  goTo(1)
  const [{ id }] = (await worker.request('debug.state')).connections
  assert.deepEqual((await worker.request('debug.connection.save', { id, name: '', port: '5005' })).connections, [{ id, name: 'Port 5005', port: 5005 }])
  assert.deepEqual((await worker.request('debug.connection.remove', { id })).connections, [])
})

test('says why it cannot connect, and stays ready for another try', async () => {
  const { worker } = await mounted()
  const web = createServer((_request, response) => response.writeHead(200).end())
  await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve))
  const { port } = web.address() as { port: number }
  const [{ id }] = (await worker.request('debug.connection.save', { name: 'Web', port: String(port) })).connections
  await assert.rejects(worker.request('debug.connect', { id }), /Could not connect to Web: port \d+ /)
  web.close()
  web.closeAllConnections()
  await assert.rejects(worker.request('debug.connect', { id }), /Could not connect to Web: nothing listens on port/)
  assert.equal((await worker.request('debug.state')).session, null)
  await assert.rejects(worker.request('debug.resume', { thread: null }), /not connected/)
  rmSync(CACHE, { recursive: true, force: true })
})
