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
 * Passes each line of stdin to the plugin, and each line of its answer to stdout as it comes: progress messages, then
 * the answer. While Orca starts, agents can be there before the plugin: it waits for it. Only a call that was not sent
 * is tried again, as a second one would run a task twice. It tells the plugin the name of the agent's app, and ends the
 * request of a call the agent cancelled.
 */
const BRIDGE = `// Written by the JVM Build Runner plugin of Orca: passes an agent's MCP messages to the plugin.
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { createInterface } from 'node:readline'

const WAIT_MS = 15000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let client = ''
const pending = new Map()
const cancelled = new Set()

const post = (message, onLine) =>
  new Promise((resolve, reject) => {
    const { port, token } = JSON.parse(readFileSync(new URL('endpoint.json', import.meta.url), 'utf8'))
    const body = JSON.stringify({ cwd: process.cwd(), client, message })
    const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }
    const call = request({ host: '127.0.0.1', port, method: 'POST', path: '/', headers }, (response) => {
      if (response.statusCode !== 200) {
        response.resume()
        return reject(new Error('it answered ' + response.statusCode))
      }
      let text = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => {
        const lines = (text + chunk).split('\\n')
        text = lines.pop()
        for (const line of lines) if (line) onLine(line)
      })
      response.on('error', reject)
      response.on('end', () => {
        if (text) onLine(text)
        resolve()
      })
    })
    if (message.id !== undefined && message.id !== null) pending.set(message.id, call)
    call.on('error', reject)
    call.on('close', () => pending.delete(message.id))
    call.end(body)
  })

const send = async (message, onLine) => {
  for (const until = Date.now() + WAIT_MS; ; await sleep(300)) {
    try {
      return await post(message, onLine)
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
      if (message.method === 'initialize') client = String(message.params?.clientInfo?.name ?? '')
      if (message.method === 'notifications/cancelled') {
        const asked = message.params?.requestId
        cancelled.add(asked)
        pending.get(asked)?.destroy()
        return
      }
      await send(message, (said) => {
        if (!cancelled.has(id)) process.stdout.write(said + '\\n')
      })
    } catch (error) {
      const text = 'Cannot reach the JVM Build Runner plugin (' + error.message + '). Is Orca open, and the plugin enabled?'
      if (id !== null && !cancelled.has(id)) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message: text } }) + '\\n')
    } finally {
      cancelled.delete(id)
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
    let asked: { cwd?: unknown; client?: unknown; message?: unknown }
    try {
      asked = JSON.parse(body) as typeof asked
    } catch {
      return refuse(400)
    }
    if (typeof asked?.cwd !== 'string') return refuse(400)
    const client = typeof asked.client === 'string' ? asked.client : ''
    const message = asked.message as { method?: unknown } | undefined
    // Which apps connect: only their names, to know which ones wait for a long call.
    if (message?.method === 'initialize') log(`an agent connected: ${client || 'its app did not say its name'}`)
    // One JSON message per line: progress messages while a call waits, then the answer. An older bridge reads them all at once.
    const gaveUp = new AbortController()
    response.on('close', () => response.writableFinished || gaveUp.abort())
    response.writeHead(200, { 'content-type': 'application/x-ndjson' })
    const notify = (said: object): void => {
      if (!response.destroyed) response.write(`${JSON.stringify(said)}\n`)
    }
    const said = await answerMessage(asked.message, toolsFor(asked.cwd), { client, notify, signal: gaveUp.signal })
    if (!response.destroyed) response.end(said ? JSON.stringify(said) : '')
  }

  const server = createServer((request, response) => {
    void answer(request, response).catch((error) => {
      log(`answering an agent failed: ${String(error)}`)
      if (response.headersSent) response.end()
      else response.writeHead(500).end()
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
