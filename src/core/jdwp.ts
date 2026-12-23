// The Java Debug Wire Protocol: how a debugger and a JVM talk. Only its bytes, with no socket.
// https://docs.oracle.com/en/java/javase/21/docs/specs/jdwp/jdwp-protocol.html

export const HANDSHAKE = 'JDWP-Handshake'
const HEADER = 11
const REPLY = 0x80
/** No real message comes near it: past this, the other side does not speak JDWP. */
const MAX_PACKET = 256 * 1024 * 1024

/** An object, class, thread… of the JVM, as hexadecimal. Their size depends on the JVM. */
export type Id = string
export type IdSizes = { field: number; method: number; object: number; type: number; frame: number }
export type IdKind = keyof IdSizes

/** Command set and command. */
export const Command = {
  version: [1, 1],
  allClasses: [1, 3],
  dispose: [1, 6],
  idSizes: [1, 7],
  resumeAll: [1, 9],
  typeSignature: [2, 1],
  fields: [2, 4],
  methods: [2, 5],
  staticValues: [2, 6],
  sourceFile: [2, 7],
  superclass: [3, 1],
  lineTable: [6, 1],
  variableTable: [6, 2],
  objectType: [9, 1],
  fieldValues: [9, 2],
  stringValue: [10, 1],
  threadName: [11, 1],
  resumeThread: [11, 3],
  frames: [11, 6],
  arrayLength: [13, 1],
  arrayValues: [13, 2],
  setEvent: [15, 1],
  clearEvent: [15, 2],
  frameValues: [16, 1],
  thisObject: [16, 3]
} as const satisfies Record<string, readonly [number, number]>
export type CommandName = keyof typeof Command

export const EventKind = { step: 1, breakpoint: 2, classPrepare: 8, vmStart: 90, vmDeath: 99 } as const
export const Suspend = { none: 0, thread: 1, all: 2 } as const
export const StepDepth = { into: 0, over: 1, out: 2 } as const
export type StepKind = keyof typeof StepDepth

const ERRORS: Record<number, string> = {
  10: 'the thread is gone',
  13: 'the thread is not paused',
  20: 'the object is gone',
  30: 'the frame is gone',
  35: 'the variable is not readable here',
  101: 'the class was compiled without this information',
  112: 'the app has ended',
  511: 'the method is native'
}
export const NO_INFORMATION = 101
export const NATIVE_METHOD = 511

export class JdwpError extends Error {
  code: number
  constructor(code: number) {
    super(ERRORS[code] ?? `the JVM answered with error ${code}`)
    this.code = code
  }
}

export type Location = { typeTag: number; type: Id; method: Id; index: bigint }
/** `tag` is the letter of the JVM: `I` an int, `s` a string, `[` an array, `L` another object… */
export type Value = { tag: string; value: string | number | bigint | boolean | null }

export class Writer {
  #bytes: number[] = []
  #sizes: IdSizes
  constructor(sizes: IdSizes) {
    this.#sizes = sizes
  }
  byte(value: number): this {
    this.#bytes.push(value & 0xff)
    return this
  }
  int(value: number): this {
    return this.byte(value >> 24).byte(value >> 16).byte(value >> 8).byte(value)
  }
  long(value: bigint): this {
    return this.int(Number(BigInt.asIntN(32, value >> 32n))).int(Number(BigInt.asIntN(32, value)))
  }
  string(text: string): this {
    const bytes = new TextEncoder().encode(text)
    this.int(bytes.length)
    for (const one of bytes) this.#bytes.push(one)
    return this
  }
  id(kind: IdKind, id: Id): this {
    const hex = id.padStart(this.#sizes[kind] * 2, '0')
    for (let at = 0; at < hex.length; at += 2) this.#bytes.push(parseInt(hex.slice(at, at + 2), 16))
    return this
  }
  location({ typeTag, type, method, index }: Location): this {
    return this.byte(typeTag).id('type', type).id('method', method).long(index)
  }
  done(): Uint8Array {
    return Uint8Array.from(this.#bytes)
  }
}

export const isPrimitive = (tag: string): boolean => 'BZCSIJFDV'.includes(tag)

export class Reader {
  #view: DataView
  #bytes: Uint8Array
  #at = 0
  #sizes: IdSizes
  constructor(bytes: Uint8Array, sizes: IdSizes) {
    this.#bytes = bytes
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.#sizes = sizes
  }
  #skip(length: number): number {
    const at = this.#at
    this.#at += length
    return at
  }
  byte(): number {
    return this.#view.getUint8(this.#skip(1))
  }
  int(): number {
    return this.#view.getInt32(this.#skip(4))
  }
  long(): bigint {
    return this.#view.getBigInt64(this.#skip(8))
  }
  string(): string {
    const length = this.int()
    const at = this.#skip(length)
    return new TextDecoder().decode(this.#bytes.subarray(at, at + length))
  }
  id(kind: IdKind): Id {
    const at = this.#skip(this.#sizes[kind])
    let hex = ''
    for (const one of this.#bytes.subarray(at, this.#at)) hex += one.toString(16).padStart(2, '0')
    return hex
  }
  list<T>(read: () => T): T[] {
    return Array.from({ length: this.int() }, read)
  }
  location(): Location {
    return { typeTag: this.byte(), type: this.id('type'), method: this.id('method'), index: this.long() }
  }
  value(): Value {
    return this.#untagged(String.fromCharCode(this.byte()))
  }
  /** The items of an array: primitives come without their tag. */
  items(): Value[] {
    const tag = String.fromCharCode(this.byte())
    return this.list(() => (isPrimitive(tag) ? this.#untagged(tag) : this.value()))
  }
  #untagged(tag: string): Value {
    switch (tag) {
      case 'B':
        return { tag, value: this.#view.getInt8(this.#skip(1)) }
      case 'Z':
        return { tag, value: this.byte() !== 0 }
      case 'C':
        return { tag, value: String.fromCharCode(this.#view.getUint16(this.#skip(2))) }
      case 'S':
        return { tag, value: this.#view.getInt16(this.#skip(2)) }
      case 'I':
        return { tag, value: this.int() }
      case 'J':
        return { tag, value: this.long() }
      case 'F':
        return { tag, value: this.#view.getFloat32(this.#skip(4)) }
      case 'D':
        return { tag, value: this.#view.getFloat64(this.#skip(8)) }
      case 'V':
        return { tag, value: null }
      default: {
        const id = this.id('object')
        return { tag, value: isNone(id) ? null : id }
      }
    }
  }
}

/** The JVM's way to say null. */
export const isNone = (id: Id): boolean => /^0*$/.test(id)

export const commandPacket = (id: number, name: CommandName, data: Uint8Array): Uint8Array => {
  const packet = new Uint8Array(HEADER + data.length)
  const view = new DataView(packet.buffer)
  view.setUint32(0, packet.length)
  view.setUint32(4, id)
  packet[9] = Command[name][0]
  packet[10] = Command[name][1]
  packet.set(data, HEADER)
  return packet
}

export type Packet =
  | { id: number; reply: true; error: number; data: Uint8Array }
  | { id: number; reply: false; set: number; command: number; data: Uint8Array }

/** Cuts what arrives into packets: a chunk can hold a part of one, or many. Throws when it is not JDWP. */
export const createPacketReader = (): ((chunk: Uint8Array) => Packet[]) => {
  let chunks: Uint8Array[] = []
  let size = 0
  let wanted = HEADER
  const join = (): Uint8Array => {
    if (chunks.length === 1) return chunks[0]!
    const all = new Uint8Array(size)
    let at = 0
    for (const chunk of chunks) {
      all.set(chunk, at)
      at += chunk.length
    }
    chunks = [all]
    return all
  }
  return (chunk) => {
    chunks.push(chunk)
    size += chunk.length
    const packets: Packet[] = []
    // A large answer comes in many chunks: they are only joined once it is whole.
    while (size >= wanted) {
      const bytes = join()
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      const length = view.getUint32(0)
      if (length < HEADER || length > MAX_PACKET) throw new Error('this is not the debug port of a JVM')
      if (size < length) {
        wanted = length
        break
      }
      const id = view.getUint32(4)
      const data = bytes.slice(HEADER, length)
      packets.push(
        view.getUint8(8) & REPLY
          ? { id, reply: true, error: view.getUint16(9), data }
          : { id, reply: false, set: view.getUint8(9), command: view.getUint8(10), data }
      )
      chunks = [bytes.subarray(length)]
      size -= length
      wanted = HEADER
    }
    return packets
  }
}

export type JvmEvent =
  | { kind: 'breakpoint' | 'step'; thread: Id; location: Location }
  | { kind: 'classPrepare'; thread: Id; typeTag: number; type: Id; signature: string }
  | { kind: 'vmStart'; thread: Id }
  | { kind: 'vmDeath' }
/** What happened at one moment, and what the JVM paused for it. */
export type EventSet = { suspend: number; events: JvmEvent[] }

/** Only the events this plugin asks for, and the two a JVM always sends. */
export const readEvents = (from: Reader): EventSet => {
  const suspend = from.byte()
  const events = from.list((): JvmEvent => {
    const kind = from.byte()
    // The request it answers.
    from.int()
    switch (kind) {
      case EventKind.step:
      case EventKind.breakpoint:
        return { kind: kind === EventKind.step ? 'step' : 'breakpoint', thread: from.id('object'), location: from.location() }
      case EventKind.classPrepare: {
        const event = { kind: 'classPrepare' as const, thread: from.id('object'), typeTag: from.byte(), type: from.id('type'), signature: from.string() }
        from.int()
        return event
      }
      case EventKind.vmStart:
        return { kind: 'vmStart', thread: from.id('object') }
      case EventKind.vmDeath:
        return { kind: 'vmDeath' }
      default:
        throw new Error(`the JVM sent an event nobody asked for (${kind})`)
    }
  })
  return { suspend, events }
}

const PRIMITIVES: Record<string, string> = {
  B: 'byte',
  Z: 'boolean',
  C: 'char',
  S: 'short',
  I: 'int',
  J: 'long',
  F: 'float',
  D: 'double',
  V: 'void'
}

/** `Lcom/example/Shop$Cart;` → `com.example.Shop$Cart`, `[I` → `int[]`. */
export const typeName = (signature: string): string =>
  signature.startsWith('[') ? `${typeName(signature.slice(1))}[]` : (PRIMITIVES[signature] ?? signature.replace(/^L|;$/g, '').replace(/\//g, '.'))
