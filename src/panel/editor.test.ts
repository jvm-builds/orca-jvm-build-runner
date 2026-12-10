import { assert, test } from 'orca/testing'
import type { RunnerState } from '../core/types'
import { createEditor } from './editor'

const RUNNER: RunnerState = { runs: [], pins: [], sections: [] }
const INIT = { path: ':orders:seedDB', group: 'database' }
const NEW = { node: 'gradle:/b', buildId: '/b', module: null, name: '', line: '' }
const HELP = { items: [INIT, { path: ':orders:seedDBs' }], more: 0, from: 0, to: 8, done: false, notes: [], source: 'gradle' }

/** An editor over a worker that answers with `answers`; a function gets the input. */
const setup = (answers: Record<string, unknown> = {}) => {
  const calls: [string, Record<string, unknown>][] = []
  const done: RunnerState[] = []
  let time = 1000
  const request = (async (name: string, input: Record<string, unknown>) => {
    calls.push([name, input])
    const answer = { 'command.help': HELP, ...answers }[name] as unknown
    const value = typeof answer === 'function' ? await (answer as (input: unknown) => unknown)(input) : answer
    if (value instanceof Error) throw value
    return value
  }) as never
  const editor = createEditor(request, () => undefined, { workspaceId: () => 'ws-1', done: (runner) => void done.push(runner), now: () => time })
  return { editor, calls, done, wait: (ms: number) => (time += ms), asked: (name: string) => calls.filter(([one]) => one === name).map(([, input]) => input) }
}

test('opening shows no suggestions; typing does, with the best one ready for Enter', async () => {
  const { editor, calls } = setup()
  await editor.open(NEW)
  assert.deepEqual([editor.get()?.help?.items, editor.get()?.active], [[], -1])
  await editor.type('ord seed', 8)
  assert.deepEqual(calls.at(-1), ['command.help', { buildId: '/b', module: null, line: 'ord seed', cursor: 8 }])
  assert.deepEqual([editor.get()?.help?.items.length, editor.get()?.active], [2, 0])
  editor.move(-1)
  assert.equal(editor.get()?.active, 1)
  editor.move(1)
  assert.equal(editor.get()?.active, 0)
})

test('picking a suggestion puts it in the line and leaves Enter to save', async () => {
  const { editor } = setup()
  await editor.open(NEW)
  await editor.type('ord seed', 8)
  await editor.pick(0)
  const state = editor.get()
  assert.deepEqual([state?.line, state?.cursor, state?.active, state?.help?.items], [':orders:seedDB ', 15, -1, []])
})

test('a whole task is not offered to Enter again', async () => {
  const { editor } = setup({ 'command.help': { ...HELP, done: true } })
  await editor.open(NEW)
  await editor.type(':orders:seedDB', 14)
  assert.equal(editor.get()?.active, -1)
})

test('only the answer for the newest text counts', async () => {
  const waiting: ((help: unknown) => void)[] = []
  const { editor } = setup({ 'command.help': () => new Promise((resolve) => waiting.push(resolve)) })
  void editor.open(NEW)
  const first = editor.type('i', 1)
  const second = editor.type('in', 2)
  waiting[2]({ ...HELP, to: 2 })
  await second
  waiting[1]({ ...HELP, to: 1, items: [] })
  await first
  assert.equal(editor.get()?.help?.to, 2)
  // Closed meanwhile: a late answer does not open it again.
  const third = editor.type('ini', 3)
  editor.close()
  waiting[3](HELP)
  await third
  assert.equal(editor.get(), null)
})

test('saving closes the editor; a refused name stays in it', async () => {
  const { editor, asked, done } = setup({ 'command.save': RUNNER })
  await editor.open({ ...NEW, id: 'reset0001', name: 'Reset', line: ':orders:seedDB' })
  // Enter held down, or pressed twice.
  await Promise.all([editor.save(), editor.save()])
  assert.deepEqual(asked('command.save'), [{ buildId: '/b', module: null, id: 'reset0001', name: 'Reset', line: ':orders:seedDB' }])
  assert.deepEqual([editor.get(), done], [null, [RUNNER]])

  const refused = setup({ 'command.save': new Error('Give the command a name.') })
  await refused.editor.open(NEW)
  await refused.editor.save()
  assert.equal(refused.editor.get()?.error, 'Give the command a name.')
  refused.editor.setName('Reset')
  assert.equal(refused.editor.get()?.error, null)
  assert.equal(refused.done.length, 0)
})

test('run once: not saved, and confirmed by a second click when the worker asks', async () => {
  const { editor, asked, done, wait } = setup({ 'command.run': (input: { sure?: boolean }) => (input.sure ? RUNNER : { ...RUNNER, ask: true }) })
  await editor.open({ ...NEW, line: ':orders:seedDB' })
  await editor.runOnce()
  assert.equal(editor.get()?.asking, true)
  wait(200)
  await editor.runOnce()
  assert.equal(asked('command.run').length, 1, 'a double click is no second thought')
  // Another line must be asked about again.
  await editor.type(':orders:seedDBs', 15)
  assert.equal(editor.get()?.asking, false)
  await editor.runOnce()
  wait(1000)
  await editor.runOnce()
  assert.deepEqual(asked('command.run').map((input) => [input.line, input.sure]), [[':orders:seedDB', undefined], [':orders:seedDBs', undefined], [':orders:seedDBs', true]])
  assert.deepEqual([editor.get(), done, asked('command.save')], [null, [RUNNER], []])
})
