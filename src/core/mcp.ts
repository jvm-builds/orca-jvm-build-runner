// The little of the Model Context Protocol that offers tools to an agent: JSON-RPC messages in, answers out.

export type Tool = {
  name: string
  description: string
  /** JSON Schema of what it takes. */
  inputSchema: { type: 'object'; properties: Record<string, { type: 'string' | 'integer' | 'boolean'; description: string }>; required?: string[] }
}

/** What a tool answers; `failed` when it could not do what it was asked. */
export type ToolAnswer = { text: string; failed?: boolean }

/** About one call. */
export type CallContext = {
  /** The name the agent's app gave when it connected, such as "claude-code"; empty when unknown. */
  client: string
  /** Tells the agent's app how the call goes, while it waits; null when it did not ask for that. */
  progress: ((message: string) => void) | null
  /** Aborted once the agent gave up the call. */
  signal: AbortSignal | null
}

/** How a message is answered: who asks, and where the messages that come before the answer go. */
export type Channel = { client?: string; notify?: ((message: object) => void) | null; signal?: AbortSignal | null }

export type ToolServer = {
  name: string
  version: string
  /** Told to the agent once, about all the tools; null when there is nothing to say. */
  instructions: () => Promise<string | null>
  /** Those offered now. */
  tools: () => Promise<readonly Tool[]>
  call: (tool: string, args: Record<string, string>, context: CallContext) => Promise<ToolAnswer>
}

/** The versions these messages are the same in, newest first. */
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']

const INVALID_REQUEST = -32600
const NO_METHOD = -32601

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})

/** The answer to one message, or null for a notification, which takes none. */
export const answerMessage = async (message: unknown, server: ToolServer, { client = '', notify = null, signal = null }: Channel = {}): Promise<object | null> => {
  const { id, method, params: given } = record(message)
  const error = (code: number, text: string): object => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message: text } })
  if (typeof method !== 'string') return error(INVALID_REQUEST, 'Not a request')
  if (id === undefined || id === null) return null
  const result = (value: object): object => ({ jsonrpc: '2.0', id, result: value })
  const params = record(given)
  if (method === 'initialize') {
    const instructions = await server.instructions()
    return result({
      protocolVersion: VERSIONS.find((version) => version === params.protocolVersion) ?? VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name: server.name, version: server.version },
      ...(instructions === null ? {} : { instructions })
    })
  }
  if (method === 'ping') return result({})
  if (method === 'tools/list') return result({ tools: await server.tools() })
  if (method === 'tools/call') {
    // Numbers count as their text: task_output takes line numbers.
    const args = Object.fromEntries(Object.entries(record(params.arguments)).flatMap(([name, value]) => (typeof value === 'string' ? [[name, value]] : typeof value === 'number' || typeof value === 'boolean' ? [[name, String(value)]] : [])))
    // The progress of a call has the token it came with, and grows at each message.
    const token = record(params._meta).progressToken
    let count = 0
    const progress =
      notify && (typeof token === 'string' || typeof token === 'number')
        ? (text: string): void => notify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++count, message: text } })
        : null
    const { text, failed } = await server
      .call(String(params.name), args, { client, progress, signal })
      .catch((reason: unknown): ToolAnswer => ({ text: reason instanceof Error ? reason.message : String(reason), failed: true }))
    return result({ content: [{ type: 'text', text }], ...(failed ? { isError: true } : {}) })
  }
  return error(NO_METHOD, `Method not found: ${method}`)
}
