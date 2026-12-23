// The debugger through the worker, as far as it goes without a JVM: what is saved, and what is refused.
import { createServer } from 'node:http'
import { createServer as createSocketServer } from 'node:net'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import type { JsonValue } from 'orca'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createPacketReader, HANDSHAKE, Writer, type Packet } from './core/jdwp'
import { sourceId } from './core/source-id'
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

const mounted = async (storage: Record<string, JsonValue> = {}) => {
  let at = 0
  const opened: string[] = []
  const host = mockHost({
    storage,
    results: {
      'workspace.readContext': () => ({ workspaceId: `ws-${at}`, branch: 'main', displayName: `w${at}`, terminals: [] }),
      'workspace.list': { workspaces: roots.map((path, i) => ({ id: `ws-${i}`, kind: 'worktree', name: `w${i}`, path, branch: 'main', hostId: 'local', project: 'shop', projectId: 'p1' })), truncated: false },
      'statusBar.update': { ok: true }
    }
  })
  const plugin = { default: main.activateWith(async () => undefined, undefined, {
    openFile: async (root, path, line) => void opened.push(`edit ${root}/${path}:${line}`),
    openCode: async (root, path) => void opened.push(`${root}/${path}`)
  }), deactivate: main.deactivate }
  return { host, worker: await mountWorker(plugin, { host }), opened, goTo: (next: number) => (at = next) }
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
  assert.deepEqual(opened, [`${roots[0]}/${SHOP}`])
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

test('a class without a line opens its file where the class starts, and adds nothing', async () => {
  const { worker, opened } = await mounted()
  for (const text of ['OrderService:', 'OrderService', SHOP]) assert.deepEqual((await worker.request('debug.file.open', { text })).breakpoints, [])
  assert.deepEqual(opened, Array(3).fill(`${roots[0]}/${SHOP}`))
  assert.equal((await worker.request('code.state', { root: roots[0], path: SHOP })).reveal?.line, 3)
  const refused = (text: string, why: RegExp) => assert.rejects(worker.request('debug.file.open', { text }), why)
  await refused('Missing:', /There is no Missing.java/)
  await refused('Util', /2 files have that name/)
  await refused('OrderService:x', /Type a class/)
})

test('the Debug view finds its file, and its margin adds and removes breakpoints', async () => {
  const { worker, opened, goTo } = await mounted()
  const text = 'package com.example.shop;\n\nclass OrderService {\n}\n'
  const file = { root: roots[0], path: SHOP }
  assert.equal(await worker.request('code.open', sourceId('class Gone {}')), null)
  const found = await worker.request('code.open', sourceId(text))
  assert.deepEqual([found?.root, found?.path, found?.breakpoints, found?.here, found?.reveal], [roots[0], SHOP, [], null, null])
  const added = await worker.request('code.toggle', { ...file, line: 3 })
  assert.deepEqual(added.breakpoints.map(({ line, on }) => [line, on]), [[3, true]])
  // The Debug tab has it too, and sends the view to its line.
  const { breakpoints } = await worker.request('debug.state')
  await worker.request('debug.breakpoint.open', { id: breakpoints[0].id })
  assert.equal((await worker.request('code.state', file)).reveal?.line, 3)
  assert.deepEqual((await worker.request('code.toggle', { ...file, line: 3 })).breakpoints, [])
  await assert.rejects(worker.request('code.toggle', { ...file, line: 99 }), /has no line 99/)
  await assert.rejects(worker.request('code.toggle', { root: roots[0], path: '../secret.java', line: 1 }), /not a file of this worktree/)
  await worker.request('code.edit', { ...file, line: 2 })
  assert.equal(opened.at(-1), `edit ${roots[0]}/${SHOP}:2`)
  goTo(1)
  assert.equal((await worker.request('code.open', sourceId(text)))?.root, roots[1])
})

test('mutes every breakpoint without changing them, and removes them all, in one worktree', async () => {
  const { worker, goTo } = await mounted()
  await worker.request('debug.breakpoint.add', { text: 'OrderService:2' })
  const [{ id }] = (await worker.request('debug.breakpoint.add', { text: 'OrderService:3' })).breakpoints
  await worker.request('debug.breakpoint.set', { id, on: false })
  const muted = await worker.request('debug.breakpoints.mute', { on: true })
  assert.deepEqual([muted.muted, muted.breakpoints.map(({ on }) => on)], [true, [false, true]])
  goTo(1)
  assert.equal((await worker.request('debug.state')).muted, false)
  await worker.request('debug.breakpoint.add', { text: 'OrderService:1' })
  goTo(0)
  assert.equal((await worker.request('debug.breakpoints.mute', { on: false })).muted, false)
  assert.deepEqual((await worker.request('debug.breakpoints.remove')).breakpoints, [])
  goTo(1)
  assert.equal((await worker.request('debug.state')).breakpoints.length, 1)
})

test('a step with nothing paused only says so', async () => {
  const { worker } = await mounted()
  assert.equal(await worker.command('debug-step-over'), 'The debugger has nothing paused.')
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

const SIZES = { field: 8, method: 8, object: 8, type: 8, frame: 8 }
const until = async (is: () => Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 200 && !(await is()); i++) await new Promise((resolve) => setTimeout(resolve, 10))
}

/** The debug port of a JVM that pauses its threads 1 and 2, whose stacks cannot be read. `refuses`: threads it does not resume. */
const pausedJvm = async () => {
  const refuses = new Set<string>()
  const resumed: string[] = []
  const server = createSocketServer((socket) => {
    const read = createPacketReader()
    let greeted = false
    const packet = (id: number, flags: number, a: number, b: number, data: Uint8Array): void => {
      const bytes = new Uint8Array(11 + data.length)
      const view = new DataView(bytes.buffer)
      view.setUint32(0, bytes.length)
      view.setUint32(4, id)
      bytes.set([flags, a, b], 8)
      bytes.set(data, 11)
      socket.write(bytes)
    }
    const pause = (thread: string): void =>
      packet(900 + Number(thread), 0, 64, 100, new Writer(SIZES).byte(1).int(1).byte(1).int(1).id('object', thread).location({ typeTag: 1, type: '1', method: '1', index: 0n }).done())
    const answer = (one: Packet): void => {
      if (one.reply) return
      const to = new Writer(SIZES)
      const what = `${one.set}.${one.command}`
      const thread = one.data.length === 8 ? String(one.data[7]) : ''
      if (what === '1.7') for (let i = 0; i < 5; i++) to.int(8)
      if (what === '1.1') to.string('Fake').int(17).int(0).string('21').string('Fake VM')
      if (what === '11.1') to.string(`worker-${thread}`)
      if (what === '11.3' && !refuses.has(thread)) resumed.push(thread)
      const error = what === '11.6' ? 13 : what === '11.3' && refuses.has(thread) ? 113 : 0
      packet(one.id, 0x80, 0, error, error ? new Uint8Array(0) : to.done())
    }
    socket.on('data', (chunk) => {
      if (greeted) return read(chunk).forEach(answer)
      greeted = true
      socket.write(HANDSHAKE)
      if (chunk.length > HANDSHAKE.length) read(chunk.slice(HANDSHAKE.length)).forEach(answer)
      setTimeout(() => ['1', '2'].forEach(pause), 200)
    })
    socket.on('error', () => undefined)
  })
  await new Promise<void>((resolve) => server.listen({ host: '127.0.0.1', port: 0 }, resolve))
  return { port: (server.address() as { port: number }).port, refuses, resumed, close: () => server.close() }
}

test('a paused thread always shows, and stays there when the JVM does not let it go; the others go on', async () => {
  const jvm = await pausedJvm()
  const { worker } = await mounted()
  const [{ id }] = (await worker.request('debug.connection.save', { name: 'Shop', port: String(jvm.port) })).connections
  await worker.request('debug.connect', { id })
  const state = () => worker.request('debug.state')
  await until(async () => (await state()).stops.length === 2)
  const { stops } = await state()
  assert.deepEqual(stops.map(({ threadName }) => threadName).sort(), ['worker-1', 'worker-2'], 'though their stacks could not be read')

  jvm.refuses.add('1')
  await assert.rejects(worker.request('debug.resume', { thread: null }), /error 113/)
  assert.deepEqual((await state()).stops.map(({ threadName }) => threadName), ['worker-1'])
  assert.deepEqual(jvm.resumed, ['2'])
  const [{ thread }] = (await state()).stops
  await assert.rejects(worker.request('debug.step', { thread, kind: 'over' }))
  assert.equal((await state()).stops.length, 1)
  jvm.refuses.clear()
  assert.deepEqual((await worker.request('debug.resume', { thread: null })).stops, [])
  await worker.request('debug.disconnect', { id })
  jvm.close()
})

test('the breakpoints of a deleted worktree are forgotten, not those of one that Orca lists or that is still there', async () => {
  const kept = (root: string, id: string) => ({ id, root, path: SHOP, line: 3, type: 'com.example.shop.OrderService', on: true, pause: 'thread' })
  ensureDir(`${CACHE}/unlisted`)
  const { host } = await mounted({ breakpoints: [kept(roots[0], 'a'), kept(`${CACHE}/deleted`, 'b'), kept(`${CACHE}/unlisted`, 'c'), kept(/^[a-z]:/i.test(CACHE) ? 'B:/no-such-drive/shop' : '/gone/shop', 'd')] })
  const ids = () => (host.data().storage.breakpoints as { id: string }[]).map((one) => one.id)
  await until(async () => !ids().includes('b'))
  assert.deepEqual(ids(), /^[a-z]:/i.test(CACHE) ? ['a', 'c', 'd'] : ['a', 'c'])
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
  assert.equal((await worker.request('debug.state')).sessions.length, 0)
  // Nothing is paused: nothing to resume, and nothing to say.
  assert.equal((await worker.request('debug.resume', { thread: null })).current, null)
  rmSync(CACHE, { recursive: true, force: true })
})
