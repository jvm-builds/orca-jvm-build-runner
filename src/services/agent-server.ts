// How agents reach the plugin. Orca starts the manifest's MCP server for each agent: `node -e`, as a manifest cannot
// name the plugin's folder, which loads the script written here. That script only passes messages on, to this server
// on 127.0.0.1, with a token that is in a file only the person can read.
import { writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { answerMessage, type ToolServer } from '../core/mcp'
import { ensureDir } from './cache-dir'

/** A message is a name or a command line. */
const MAX_BODY = 64 * 1024

/**
 * Passes each line of stdin to the plugin and its answer to stdout. While Orca starts, agents can be there before the
 * plugin: it waits for it. Only a call that was not sent is tried again, as a second one would run a task twice.
 */
const BRIDGE = `// Written by the JVM Build Runner plugin of Orca: passes an agent's MCP messages to the plugin.
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { createInterface } from 'node:readline'

const WAIT_MS = 15000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const post = (message) =>
  new Promise((resolve, reject) => {
    const { port, token } = JSON.parse(readFileSync(new URL('endpoint.json', import.meta.url), 'utf8'))
    const body = JSON.stringify({ cwd: process.cwd(), message })
    const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }
    const call = request({ host: '127.0.0.1', port, method: 'POST', path: '/', headers }, (response) => {
      let text = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => (text += chunk))
      response.on('error', reject)
      response.on('end', () => (response.statusCode === 200 ? resolve(text) : reject(new Error('it answered ' + response.statusCode))))
    })
    call.on('error', reject)
    call.end(body)
  })

const send = async (message) => {
  for (const until = Date.now() + WAIT_MS; ; await sleep(300)) {
    try {
      return await post(message)
    } catch (error) {
      if (!['ENOENT', 'ECONNREFUSED'].includes(error.code) || Date.now() > until) throw error
    }
  }
}

createInterface({ input: process.stdin })
  .on('line', async (line) => {
    if (!line.trim()) return
    let id = null
    try {
      const message = JSON.parse(line)
      id = message.id ?? null
      const answer = await send(message)
      if (answer) process.stdout.write(answer + '\\n')
    } catch (error) {
      const text = 'Cannot reach the JVM Build Runner plugin (' + error.message + '). Is Orca open, and the plugin enabled?'
      if (id !== null) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message: text } }) + '\\n')
    }
  })
  .on('close', () => process.exit(0))
`

const readBody = async (request: IncomingMessage): Promise<string | null> => {
  const decoder = new TextDecoder()
  let text = ''
  for await (const chunk of request) {
    text += decoder.decode(chunk, { stream: true })
    if (text.length > MAX_BODY) return null
  }
  return text + decoder.decode()
}

/** `toolsFor`: what an agent that works in this folder is offered. */
export const startAgentServer = (cache: string, toolsFor: (cwd: string) => ToolServer, log: (message: string) => void): { close: () => void } => {
  const token = `${crypto.randomUUID()}${crypto.randomUUID()}`

  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const refuse = (status: number): void => response.writeHead(status).end()
    if (request.headers.authorization !== `Bearer ${token}`) return refuse(401)
    if (request.method !== 'POST') return refuse(405)
    const body = await readBody(request)
    if (body === null) return refuse(413)
    let asked: { cwd?: unknown; message?: unknown }
    try {
      asked = JSON.parse(body) as typeof asked
    } catch {
      return refuse(400)
    }
    if (typeof asked?.cwd !== 'string') return refuse(400)
    const said = await answerMessage(asked.message, toolsFor(asked.cwd))
    response.writeHead(200, { 'content-type': 'application/json' }).end(said ? JSON.stringify(said) : '')
  }

  const server = createServer((request, response) => {
    void answer(request, response).catch((error) => {
      log(`answering an agent failed: ${String(error)}`)
      response.writeHead(500).end()
    })
  })
  server.on('error', (error) => log(`agents cannot reach the plugin: ${String(error)}`))
  server.listen(0, '127.0.0.1', () => {
    const address = server.address()
    if (!address || typeof address === 'string') return
    try {
      const dir = `${cache}/agent`
      ensureDir(dir)
      writeFileSync(`${dir}/mcp.mjs`, BRIDGE, { mode: 0o600 })
      writeFileSync(`${dir}/endpoint.json`, JSON.stringify({ port: address.port, token }), { mode: 0o600 })
    } catch (error) {
      log(`agents cannot reach the plugin: ${String(error)}`)
    }
  })
  // Never keeps the worker process (or a test run) alive on its own.
  server.unref()

  return {
    close: () => {
      server.close()
      server.closeAllConnections()
    }
  }
}
