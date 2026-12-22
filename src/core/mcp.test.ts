import { assert, test } from 'orca/testing'
import { answerMessage, type CallContext, type ToolServer } from './mcp'

/** A server whose one tool says how it was called, and tells its progress twice. */
const server = (seen: CallContext[]): ToolServer => ({
  name: 'test',
  version: '1',
  instructions: async () => null,
  tools: async () => [],
  call: async (_tool, args, context) => {
    seen.push(context)
    context.progress?.('half')
    context.progress?.('almost')
    return { text: JSON.stringify(args) }
  }
})

const callWith = (params: object) => ({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'any', arguments: { line: 12 }, ...params } })

test('a call with a progress token tells its progress before it answers', async () => {
  const seen: CallContext[] = []
  const sent: object[] = []
  const answer = await answerMessage(callWith({ _meta: { progressToken: 'p1' } }), server(seen), { client: 'claude-code', notify: (message) => sent.push(message) })
  assert.equal(seen[0].client, 'claude-code')
  assert.deepEqual(sent, [
    { jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: 'p1', progress: 1, message: 'half' } },
    { jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: 'p1', progress: 2, message: 'almost' } }
  ])
  assert.deepEqual(answer, { jsonrpc: '2.0', id: 3, result: { content: [{ type: 'text', text: '{"line":"12"}' }] } })
})

test('without a token, or nowhere to send it, no progress', async () => {
  const seen: CallContext[] = []
  const sent: object[] = []
  await answerMessage(callWith({}), server(seen), { notify: (message) => sent.push(message) })
  await answerMessage(callWith({ _meta: { progressToken: 7 } }), server(seen))
  assert.deepEqual(sent, [])
  assert.deepEqual(seen.map(({ client, progress }) => [client, progress]), [['', null], ['', null]])
})
