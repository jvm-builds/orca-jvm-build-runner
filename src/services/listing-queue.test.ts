import { assert, test } from 'orca/testing'
import { createListingQueue } from './listing-queue'

const sleep = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

/** A queue whose runs end when the test says so. */
const queueWith = (quiet: Record<string, number> = {}) => {
  const started: string[] = []
  const changed: string[] = []
  let end: () => void = () => undefined
  const queue = createListingQueue({
    run: (id, asked) => {
      started.push(asked ? `${id}!` : id)
      return new Promise((resolve) => (end = resolve))
    },
    quietIn: (id) => quiet[id] ?? 0,
    changed: (id) => changed.push(id)
  })
  const finish = async () => {
    end()
    await sleep()
  }
  return { queue, started, changed, finish }
}

test('one build at a time, each only once, those asked for first', async () => {
  const { queue, started, changed, finish } = queueWith()
  queue.add(['a', 'b', 'c'], false)
  queue.add(['a', 'b'], false)
  assert.deepEqual([started, queue.stateOf('a'), queue.stateOf('b'), queue.stateOf('x')], [['a'], 'loading', 'waiting', null])
  queue.add(['a'], true)
  queue.add(['d'], true)
  queue.add(['c'], true)
  queue.add(['c', 'd'], false)
  for (let i = 0; i < 6; i++) await finish()
  assert.deepEqual(started, ['a', 'd!', 'c!', 'b'])
  assert.deepEqual(changed, ['a', 'd', 'c', 'b'])
  assert.equal(queue.stateOf('b'), null)
})

test('a build whose files still change lets others go first; a click does not wait', async () => {
  const quiet: Record<string, number> = { a: 30, b: 0 }
  const { queue, started, changed, finish } = queueWith(quiet)
  queue.add(['a', 'b'], false)
  assert.deepEqual([started, queue.stateOf('a')], [['b'], 'waiting'])
  await finish()
  assert.equal(queue.stateOf('a'), 'waiting')
  // Another edit, seen when its time was up.
  quiet.a = 20
  await sleep(35)
  assert.deepEqual(started, ['b'])
  quiet.a = 0
  await sleep(60)
  assert.deepEqual([started, changed], [['b', 'a'], ['b', 'a']], 'the panel hears that the wait is over')
  await finish()
  quiet.a = 10_000
  queue.add(['a'], false)
  queue.add(['a'], true)
  assert.deepEqual(started, ['b', 'a', 'a!'])
})

test('leaving a worktree takes out what waits to load by itself', async () => {
  const { queue, started, finish } = queueWith()
  queue.add(['a', 'b', 'c'], false)
  queue.add(['d'], true)
  queue.drop((id) => id === 'c')
  for (let i = 0; i < 4; i++) await finish()
  assert.deepEqual(started, ['a', 'd!', 'c'])
})
