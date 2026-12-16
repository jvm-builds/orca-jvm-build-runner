// The little of the Model Context Protocol that offers tools to an agent: JSON-RPC messages in, answers out.

export type Tool = {
  name: string
  description: string
  /** JSON Schema of what it takes. */
  inputSchema: { type: 'object'; properties: Record<string, { type: 'string'; description: string }>; required?: string[] }
}

/** What a tool answers; `failed` when it could not do what it was asked. */
export type ToolAnswer = { text: string; failed?: boolean }

export type ToolServer = {
  name: string
  version: string
  /** Told to the agent once, about all the tools; null when there is nothing to say. */
  instructions: () => Promise<string | null>
  /** Those offered now. */
  tools: () => Promise<readonly Tool[]>
  call: (tool: string, args: Record<string, string>) => Promise<ToolAnswer>
}

/** The versions these messages are the same in, newest first. */
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']

const INVALID_REQUEST = -32600
const NO_METHOD = -32601

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})

/** The answer to one message, or null for a notification, which takes none. */
export const answerMessage = async (message: unknown, server: ToolServer): Promise<object | null> => {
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
    const args = Object.fromEntries(Object.entries(record(params.arguments)).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
    const { text, failed } = await server
      .call(String(params.name), args)
      .catch((reason: unknown): ToolAnswer => ({ text: reason instanceof Error ? reason.message : String(reason), failed: true }))
    return result({ content: [{ type: 'text', text }], ...(failed ? { isError: true } : {}) })
  }
  return error(NO_METHOD, `Method not found: ${method}`)
}
