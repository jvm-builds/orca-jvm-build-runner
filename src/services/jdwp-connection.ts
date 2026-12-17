// A connection to the debug port of a JVM: commands and their answers, and the events it sends.
import { connect } from 'node:net'
import {
  commandPacket,
  createPacketReader,
  HANDSHAKE,
  JdwpError,
  readEvents,
  Reader,
  Writer,
  type CommandName,
  type EventSet,
  type IdSizes
} from '../core/jdwp'

/** A debug port answers at once: past this, something else listens there. */
const CONNECT_MS = 5_000
/** Listing the classes of a large app takes the longest. */
const ANSWER_MS = 20_000
/** A JVM closes its port for a moment when a debugger leaves. */
const REOPEN_MS = 1_500
const RETRY_MS = 100
const ENDED = 'the app has ended, or closed its debug port'

export type Jdwp = {
  ask: <T>(name: CommandName, write: (to: Writer) => Writer, read: (from: Reader) => T) => Promise<T>
  close: () => void
}

type Listeners = { onEvents: (set: EventSet) => void; onClose: (reason: string) => void }
type Waiting = { resolve: (data: Uint8Array) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }

class Refused extends Error {}

const connectOnce = (port: number, { onEvents, onClose }: Listeners): Promise<Jdwp> =>
  new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port })
    socket.setNoDelay(true)
    const waiting = new Map<number, Waiting>()
    const packets = createPacketReader()
    let nextId = 1
    // Until the JVM says so. Every one since Java 5 has ids of 8 bytes.
    let sizes: IdSizes = { field: 8, method: 8, object: 8, type: 8, frame: 8 }
    let state: 'greeting' | 'open' | 'closed' = 'greeting'
    let ready = false
    let greeting = ''

    const end = (reason: string, refused = false): void => {
      if (state === 'closed') return
      state = 'closed'
      clearTimeout(slow)
      socket.destroy()
      for (const asked of waiting.values()) {
        clearTimeout(asked.timer)
        asked.reject(new Error(reason))
      }
      waiting.clear()
      if (ready) onClose(reason)
      else reject(refused ? new Refused(reason) : new Error(reason))
    }
    const slow = setTimeout(() => end(`port ${port} does not answer like the debug port of a JVM`), CONNECT_MS)

    const ask: Jdwp['ask'] = async (name, write, read) => {
      if (state !== 'open') throw new Error('not connected to the app')
      const id = nextId++
      const data = await new Promise<Uint8Array>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id)
          reject(new Error('the app did not answer the debugger'))
        }, ANSWER_MS)
        waiting.set(id, { resolve, reject, timer })
        socket.write(commandPacket(id, name, write(new Writer(sizes)).done()))
      })
      return read(new Reader(data, sizes))
    }

    const receive = (chunk: Uint8Array): void => {
      for (const packet of packets(chunk)) {
        if (!packet.reply) {
          if (packet.set === 64 && packet.command === 100) onEvents(readEvents(new Reader(packet.data, sizes)))
          continue
        }
        const asked = waiting.get(packet.id)
        if (!asked) continue
        waiting.delete(packet.id)
        clearTimeout(asked.timer)
        if (packet.error) asked.reject(new JdwpError(packet.error))
        else asked.resolve(packet.data)
      }
    }

    const greeted = async (rest: Uint8Array): Promise<void> => {
      state = 'open'
      const sized = ask('idSizes', (to) => to, (from) => ({ field: from.int(), method: from.int(), object: from.int(), type: from.int(), frame: from.int() }))
      receive(rest)
      sizes = await sized
      clearTimeout(slow)
      ready = true
      resolve({ ask, close: () => end('disconnected') })
    }

    socket.on('connect', () => void socket.write(HANDSHAKE))
    socket.on('data', (chunk) => {
      try {
        if (state === 'open') return receive(chunk)
        if (state === 'closed') return
        const missing = HANDSHAKE.length - greeting.length
        greeting += String.fromCharCode(...chunk.subarray(0, missing))
        if (!HANDSHAKE.startsWith(greeting)) end(`port ${port} is not the debug port of a JVM`)
        else if (greeting === HANDSHAKE) greeted(chunk.subarray(missing)).catch((error) => end((error as Error).message))
      } catch (error) {
        end((error as Error).message)
      }
    })
    socket.on('error', (error) => {
      if (ready) end(ENDED)
      else if (error.code === 'ECONNREFUSED') end(`nothing listens on port ${port}: the app is not started in debug, or another debugger is connected`, true)
      else end(error.message)
    })
    socket.on('close', () => end(ENDED))
  })

/** Only to this computer: the protocol has no password, and lets anyone run code in the app. */
export const connectJdwp = async (port: number, listeners: Listeners): Promise<Jdwp> => {
  for (const until = Date.now() + REOPEN_MS; ; await new Promise((resolve) => setTimeout(resolve, RETRY_MS))) {
    try {
      return await connectOnce(port, listeners)
    } catch (error) {
      if (!(error instanceof Refused) || Date.now() > until) throw error
    }
  }
}
