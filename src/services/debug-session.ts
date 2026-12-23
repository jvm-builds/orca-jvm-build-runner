// A debugger attached to one app: its breakpoints, the threads they pause, and what their variables hold. Read-only.
import {
  EventKind,
  isNone,
  isPrimitive,
  JdwpError,
  NATIVE_METHOD,
  NO_INFORMATION,
  StepDepth,
  Suspend,
  typeName,
  type EventSet,
  type Id,
  type JvmEvent,
  type Location,
  type StepKind,
  type Value
} from '../core/jdwp'
import { decimalText, type BreakpointState, type ObjectRef, type Variable } from '../core/debug'
import { localAt } from '../core/hover'
import type { Jdwp, JdwpListeners } from './jdwp-connection'

/** `type` is the class of the file, `com.example.Shop`: its nested classes are looked at too. */
export type Breakpoint = { type: string; line: number; pause: 'thread' | 'all' }
export type Stop = { thread: Id; threadName: string; reason: 'breakpoint' | 'step'; breakpoints: Breakpoint[] }
export type Frame = { id: Id; type: string; method: string; line: number | null; file: string | null; location: Location }

type Listeners = {
  onStop: (stop: Stop) => void
  /** When the app loads the class of a breakpoint. */
  onBreakpoint: (breakpoint: Breakpoint, state: BreakpointState) => void
  onClose: (reason: string) => void
  log: (message: string) => void
}
type Line = { index: bigint; line: number }
type Field = { id: Id; name: string; isStatic: boolean }
type Placed = { breakpoint: Breakpoint; signature: string; prepares: number[]; places: Map<string, number>; loaded: boolean }

const MAX_FRAMES = 60
const MAX_ITEMS = 100
const MAX_TEXT = 1_000
/** The table of a map has more places than entries. */
const MAX_TABLE = 100_000
const STATIC = 8
const PREPARED = 2
/** "Step into" goes through these without stopping. */
const PASSED = ['java.*', 'javax.*', 'jakarta.*', 'jdk.*', 'sun.*', 'com.sun.*']
const BOXES = /^java\.lang\.(Integer|Long|Short|Byte|Boolean|Character|Double|Float)$/
const LISTS = /^java\.util\.(ArrayList|Arrays\$ArrayList|ImmutableCollections\$ListN)$/
const MAPS = /^java\.util\.(LinkedHashMap|HashMap)$/
const SETS = /^java\.util\.(LinkedHashSet|HashSet)$/
/** What BigDecimal holds in `intCompact` when the number does not fit there. */
const NOT_COMPACT = -(2n ** 63n)

const placeKey = ({ type, method, index }: Location): string => `${type} ${method} ${index}`

/** For what a class can be compiled without, and native methods never have. */
const orElse =
  <T>(instead: T) =>
  (error: unknown): T => {
    if (error instanceof JdwpError && (error.code === NO_INFORMATION || error.code === NATIVE_METHOD)) return instead
    throw error
  }

/** Classes do not change while the app runs: each question is asked once. */
const once = <T>(read: (key: string) => Promise<T>): ((key: string) => Promise<T>) => {
  const known = new Map<string, Promise<T>>()
  return (key) => {
    let found = known.get(key)
    if (!found) {
      known.set(key, (found = read(key)))
      found.catch(() => known.delete(key))
    }
    return found
  }
}

export type DebugSession = Awaited<ReturnType<typeof attach>>

/** Nothing the app sends is looked at before `start`: an app that waits for its debugger waits until then. */
/** `open`: starts the protocol with the JVM, whichever side connected (services/jdwp-connection.ts). */
export const attach = async (open: (listeners: JdwpListeners) => Promise<Jdwp>, { onStop, onBreakpoint, onClose, log }: Listeners) => {
  const placed = new Map<Breakpoint, Placed>()
  /** How each paused thread was paused: every pause has to be undone the way it was made. */
  const paused = new Map<Id, number[]>()
  const steps = new Map<Id, number>()
  let start: () => void = () => undefined
  let handled: Promise<void> = new Promise((resolve) => (start = resolve))

  const jdwp: Jdwp = await open({
    // One at a time, in their order.
    onEvents: (set) => {
      handled = handled.then(() => handle(set)).catch((error) => log(`debugger: ${String(error)}`))
    },
    onClose: (reason) => {
      paused.clear()
      onClose(reason)
    }
  })
  const { ask } = jdwp
  const version = await ask('version', (to) => to, (from) => {
    from.string()
    from.int()
    from.int()
    return from.string()
  })

  // --- Classes

  const signatureOf = once((type) => ask('typeSignature', (to) => to.id('type', type), (from) => from.string()))
  const fileOf = once((type) => ask('sourceFile', (to) => to.id('type', type), (from): string | null => from.string()).catch(orElse<string | null>(null)))
  const methodsOf = once((type) =>
    ask('methods', (to) => to.id('type', type), (from) =>
      from.list(() => {
        const method = { id: from.id('method'), name: from.string() }
        from.string()
        from.int()
        return method
      })
    )
  )
  const fieldsOf = once((type) =>
    ask('fields', (to) => to.id('type', type), (from) =>
      from.list((): Field => {
        const field = { id: from.id('field'), name: from.string() }
        from.string()
        return { ...field, isStatic: (from.int() & STATIC) !== 0 }
      })
    )
  )
  const superclassOf = once((type) => ask('superclass', (to) => to.id('type', type), (from) => from.id('type')))
  const readLines = once((key) => {
    const [type, method] = key.split(' ') as [Id, Id]
    return ask('lineTable', (to) => to.id('type', type).id('method', method), (from) => {
      from.long()
      from.long()
      return from.list((): Line => ({ index: from.long(), line: from.int() }))
    }).catch(orElse<Line[]>([]))
  })
  const readSlots = once((key) => {
    const [type, method] = key.split(' ') as [Id, Id]
    return ask('variableTable', (to) => to.id('type', type).id('method', method), (from) => {
      from.int()
      return from.list(() => ({ from: from.long(), name: from.string(), signature: from.string(), length: from.int(), slot: from.int() }))
    }).catch(orElse([]))
  })
  const linesOf = (type: Id, method: Id): Promise<Line[]> => readLines(`${type} ${method}`)

  // --- Breakpoints

  const clear = (kind: number, request: number): Promise<void> => ask('clearEvent', (to) => to.byte(kind).int(request), () => undefined)
  const resumeThread = (thread: Id): Promise<void> => ask('resumeThread', (to) => to.id('object', thread), () => undefined)
  const resumeAll = (): Promise<void> => ask('resumeAll', (to) => to, () => undefined)

  /** Sets the breakpoint in one class, where its line has code. */
  const place = async (one: Placed, typeTag: number, type: Id): Promise<void> => {
    const { line, pause } = one.breakpoint
    for (const method of await methodsOf(type)) {
      const found = (await linesOf(type, method.id)).filter((entry) => entry.line === line)
      if (!found.length) continue
      // A line can have code in several places, as a `for` does: it starts at the first.
      const index = found.reduce((least, entry) => (entry.index < least ? entry.index : least), found[0]!.index)
      const location: Location = { typeTag, type, method: method.id, index }
      const key = placeKey(location)
      if (one.places.has(key)) continue
      // Taken before the JVM answers: the class can be found twice, as it loads and in the list of those loaded.
      one.places.set(key, 0)
      const suspend = pause === 'all' ? Suspend.all : Suspend.thread
      const request = await ask('setEvent', (to) => to.byte(EventKind.breakpoint).byte(suspend).int(1).byte(7).location(location), (from) => from.int())
      one.places.set(key, request)
      // Removed meanwhile.
      if (placed.get(one.breakpoint) !== one) await clear(EventKind.breakpoint, request)
    }
    one.loaded = true
  }

  const stateOf = ({ places, loaded }: Placed): BreakpointState => (places.size ? 'set' : loaded ? 'no-code' : 'waiting')
  const isOf = ({ signature }: Placed, name: string): boolean => name === `${signature};` || name.startsWith(`${signature}$`)

  /** The classes of a large app take a moment to list: it is done once for all of them. Answers in the same order. */
  const addBreakpoints = async (breakpoints: readonly Breakpoint[]): Promise<BreakpointState[]> => {
    if (!breakpoints.length) return []
    const added = breakpoints.map((breakpoint): Placed => ({
      breakpoint, signature: `L${breakpoint.type.replace(/\./g, '/')}`, prepares: [], places: new Map(), loaded: false
    }))
    // First the classes to come, then those that are there: none is missed in between.
    for (const one of added) {
      const { type } = one.breakpoint
      placed.set(one.breakpoint, one)
      for (const pattern of [type, `${type}$*`])
        one.prepares.push(
          await ask('setEvent', (to) => to.byte(EventKind.classPrepare).byte(Suspend.thread).int(1).byte(5).string(pattern), (from) => from.int())
        )
    }
    const classes = await ask('allClasses', (to) => to, (from) =>
      from.list(() => ({ typeTag: from.byte(), type: from.id('type'), name: from.string(), status: from.int() }))
    )
    for (const { typeTag, type, name, status } of classes)
      if ((status & PREPARED) !== 0) for (const one of added) if (isOf(one, name)) await place(one, typeTag, type)
    return added.map(stateOf)
  }

  const removeBreakpoint = async (breakpoint: Breakpoint): Promise<void> => {
    const one = placed.get(breakpoint)
    if (!one) return
    placed.delete(breakpoint)
    for (const request of one.prepares) await clear(EventKind.classPrepare, request)
    for (const request of one.places.values()) if (request) await clear(EventKind.breakpoint, request)
  }

  // --- Events

  const endStep = async (thread: Id): Promise<void> => {
    const request = steps.get(thread)
    if (request === undefined) return
    steps.delete(thread)
    await clear(EventKind.step, request)
  }

  const classLoaded = async ({ type, typeTag, signature }: Extract<JvmEvent, { kind: 'classPrepare' }>): Promise<void> => {
    for (const one of [...placed.values()].filter((each) => isOf(each, signature))) {
      const before = stateOf(one)
      await place(one, typeTag, type)
      if (stateOf(one) !== before) onBreakpoint(one.breakpoint, stateOf(one))
    }
  }

  const handle = async ({ suspend, events }: EventSet): Promise<void> => {
    let stop: Stop | undefined
    try {
      for (const event of events) {
        if (event.kind === 'classPrepare') await classLoaded(event)
        if (event.kind !== 'breakpoint' && event.kind !== 'step') continue
        const { thread, location } = event
        const breakpoints = [...placed.values()].filter((one) => one.places.has(placeKey(location))).map((one) => one.breakpoint)
        // It was removed while this was on its way.
        if (event.kind === 'breakpoint' && !breakpoints.length) continue
        await endStep(thread)
        const threadName = await ask('threadName', (to) => to.id('object', thread), (from) => from.string())
        stop = { thread, threadName, reason: breakpoints.length ? 'breakpoint' : 'step', breakpoints }
      }
    } finally {
      // The app never stays paused for something the person does not see.
      if (stop) paused.set(stop.thread, [...(paused.get(stop.thread) ?? []), suspend])
      else if (suspend === Suspend.all) await resumeAll()
      else if (suspend === Suspend.thread && events[0] && 'thread' in events[0]) await resumeThread(events[0].thread)
    }
    if (stop) onStop(stop)
  }

  // --- What a paused thread shows

  const framesOf = async (thread: Id): Promise<Frame[]> => {
    const found = await ask('frames', (to) => to.id('object', thread).int(0).int(-1), (from) =>
      from.list(() => ({ id: from.id('frame'), location: from.location() }))
    )
    return Promise.all(
      found.slice(0, MAX_FRAMES).map(async ({ id, location }) => {
        const { type, method, index } = location
        const [signature, file, methods, lines] = await Promise.all([signatureOf(type), fileOf(type), methodsOf(type), linesOf(type, method)])
        const at = lines.filter((entry) => entry.index <= index).reduce<Line | null>((last, entry) => (last && last.index > entry.index ? last : entry), null)
        return { id, location, type: typeName(signature), file, method: methods.find((one) => one.id === method)?.name ?? '?', line: at?.line ?? null }
      })
    )
  }

  const typeOf = (object: Id): Promise<Id> =>
    ask('objectType', (to) => to.id('object', object), (from) => {
      from.byte()
      return from.id('type')
    })

  /** Its own fields, then those it inherits. */
  const fieldsIn = async (object: Id): Promise<{ name: string; value: Value }[]> => {
    const fields: Field[] = []
    for (let type = await typeOf(object); !isNone(type); type = await superclassOf(type))
      fields.push(...(await fieldsOf(type)).filter((field) => !field.isStatic))
    if (!fields.length) return []
    const values = await ask(
      'fieldValues',
      (to) => fields.reduce((all, field) => all.id('field', field.id), to.id('object', object).int(fields.length)),
      (from) => from.list(() => from.value())
    )
    return fields.map(({ name }, at) => ({ name, value: values[at]! }))
  }

  const lengthOf = (array: Id): Promise<number> => ask('arrayLength', (to) => to.id('object', array), (from) => from.int())
  const plainText = ({ tag, value }: Value): string => (tag === 'C' ? `'${String(value)}'` : String(value))

  const textOf = (string: Id): Promise<string> => ask('stringValue', (to) => to.id('object', string), (from) => from.string())

  const show = async (name: string, value: Value): Promise<Variable> => {
    const { tag } = value
    if (isPrimitive(tag)) return { name, type: typeName(tag), text: plainText(value) }
    if (value.value === null) return { name, type: '', text: 'null' }
    const id = value.value as Id
    if (tag === 's') {
      const text = await textOf(id)
      const cut = text.length > MAX_TEXT
      return { name, type: 'java.lang.String', text: cut ? `${JSON.stringify(text.slice(0, MAX_TEXT))}… (${text.length} characters)` : JSON.stringify(text) }
    }
    const type = typeName(await signatureOf(await typeOf(id)))
    const short = type.slice(type.lastIndexOf('.') + 1)
    if (tag === '[') return { name, type, text: short.replace('[]', `[${await lengthOf(id)}]`), object: { id, tag } }
    const fields = await fieldsIn(id)
    const field = (called: string): Value | undefined => fields.find((one) => one.name === called)?.value
    if (BOXES.test(type)) return { name, type, text: plainText(field('value')!) }
    const object = { id, tag }
    const unscaled = field('intCompact')?.value
    const scale = field('scale')?.value
    if (type === 'java.math.BigDecimal' && typeof unscaled === 'bigint' && unscaled !== NOT_COMPACT && typeof scale === 'number')
      return { name, type, text: decimalText(unscaled, scale) }
    if (field('ordinal')?.tag === 'I' && field('name')?.tag === 's' && (await isEnum(id))) return { name, type, text: await textOf(field('name')!.value as Id), object }
    // What looks like a collection is opened as one.
    const size = await sizeOf(type, fields)
    return { name, type, text: size === null ? short : `${short} · ${size} ${size === 1 ? 'item' : 'items'}`, object }
  }

  const isEnum = async (object: Id): Promise<boolean> => {
    for (let type = await typeOf(object); !isNone(type); type = await superclassOf(type)) if ((await signatureOf(type)) === 'Ljava/lang/Enum;') return true
    return false
  }

  type Fields = { name: string; value: Value }[]
  const idIn = (fields: Fields, ...names: string[]): Id | null => (fields.find((one) => names.includes(one.name))?.value.value as Id | null | undefined) ?? null

  /** How many items a collection of java.util holds; null for any other object. */
  const sizeOf = async (type: string, fields: Fields): Promise<number | null> => {
    const size = fields.find((one) => one.name === 'size')?.value.value
    if (LISTS.test(type) || MAPS.test(type)) {
      if (typeof size === 'number') return size
      const array = idIn(fields, 'a', 'elements')
      return array ? lengthOf(array) : null
    }
    const map = SETS.test(type) ? idIn(fields, 'map') : null
    return map ? sizeOf('java.util.HashMap', await fieldsIn(map)) : null
  }

  const itemsOf = async (array: Id, max: number): Promise<Value[]> => {
    const length = Math.min(await lengthOf(array), max)
    return length ? ask('arrayValues', (to) => to.id('object', array).int(0).int(length), (from) => from.items()) : []
  }

  /** The first entries of a HashMap, or of those made of one. */
  const entriesOf = async (map: Fields): Promise<{ key: Value; value: Value }[]> => {
    const entries: { key: Value; value: Value }[] = []
    const follow = async (first: Id | null, next: string): Promise<void> => {
      for (let node = first; node && entries.length < MAX_ITEMS; ) {
        const fields = await fieldsIn(node)
        entries.push({ key: fields.find((one) => one.name === 'key')!.value, value: fields.find((one) => one.name === 'value')!.value })
        node = idIn(fields, next)
      }
    }
    // A LinkedHashMap has an order of its own.
    if (map.some((one) => one.name === 'head')) await follow(idIn(map, 'head'), 'after')
    else {
      const table = idIn(map, 'table')
      for (const first of table ? await itemsOf(table, MAX_TABLE) : []) await follow(first.value as Id | null, 'next')
    }
    return entries
  }

  /** The first items of an array or a collection, else the fields of an object. */
  const children = async ({ id, tag }: ObjectRef): Promise<Variable[]> => {
    const numbered = (items: readonly Value[]): Promise<Variable[]> => Promise.all(items.map((value, at) => show(`[${at}]`, value)))
    if (tag === '[') return numbered(await itemsOf(id, MAX_ITEMS))
    const type = typeName(await signatureOf(await typeOf(id)))
    const fields = await fieldsIn(id)
    const size = await sizeOf(type, fields)
    if (size !== null && LISTS.test(type)) {
      const array = idIn(fields, 'elementData', 'a', 'elements')
      return array ? numbered(await itemsOf(array, Math.min(size, MAX_ITEMS))) : []
    }
    if (size !== null && MAPS.test(type))
      return Promise.all((await entriesOf(fields)).map(async ({ key, value }) => show((await show('', key)).text, value)))
    if (size !== null) return numbered((await entriesOf(await fieldsIn(idIn(fields, 'map')!))).map((entry) => entry.key))
    return Promise.all(fields.map(({ name, value }) => show(name, value)))
  }

  /** Every variable of a method, also those that have no value yet. */
  const namesIn = async ({ location }: Frame): Promise<string[]> => (await readSlots(`${location.type} ${location.method}`)).map(({ name }) => name)

  const variables = async (thread: Id, { id, location }: Frame): Promise<Variable[]> => {
    const self = await ask('thisObject', (to) => to.id('object', thread).id('frame', id), (from): Value | null => from.value()).catch(orElse<Value | null>(null))
    const slots = await readSlots(`${location.type} ${location.method}`)
    const inScope = slots.filter((slot) => slot.name !== 'this' && slot.from <= location.index && location.index < slot.from + BigInt(slot.length))
    const values = inScope.length
      ? await ask(
          'frameValues',
          (to) => inScope.reduce((all, slot) => all.int(slot.slot).byte(slot.signature.charCodeAt(0)), to.id('object', thread).id('frame', id).int(inScope.length)),
          (from) => from.list(() => from.value())
        )
      : []
    const shown = await Promise.all(inScope.map(({ name }, at) => show(name, values[at]!)))
    return self && self.value !== null ? [await show('this', self), ...shown] : shown
  }

  /**
   * A field by its name, in `type` and the classes it extends, the nearest first. A static one is read from its class;
   * one of an object only with `object`.
   */
  const fieldValue = async (object: Id | null, type: Id, name: string): Promise<Value | undefined> => {
    for (let at = type; !isNone(at); at = await superclassOf(at)) {
      const field = (await fieldsOf(at)).find((one) => one.name === name)
      if (!field) continue
      if (field.isStatic) return (await ask('staticValues', (to) => to.id('type', at).int(1).id('field', field.id), (from) => from.list(() => from.value())))[0]
      return object === null ? undefined : (await ask('fieldValues', (to) => to.id('object', object).int(1).id('field', field.id), (from) => from.list(() => from.value())))[0]
    }
    return undefined
  }

  /**
   * What a chain of names pointed at on `line` holds, in a paused frame: `['order', 'total']`. The first is `this`, a
   * local that lives on that line and now, else a field of the paused object or a static one of its class. The next ones
   * are fields, or the length of an array. Only reads: no method is called. Null when there is nothing to show.
   */
  const read = async (thread: Id, { id, location }: Frame, chain: readonly string[], line: number): Promise<Variable | null> => {
    const [first, ...rest] = chain
    if (first === undefined) return null
    const self = await ask('thisObject', (to) => to.id('object', thread).id('frame', id), (from): Value | null => from.value()).catch(orElse<Value | null>(null))
    const selfId = self && self.value !== null ? (self.value as Id) : null
    let value: Value | undefined
    if (first === 'this') value = selfId ? self! : undefined
    else {
      const key = `${location.type} ${location.method}`
      const [slots, lines] = await Promise.all([readSlots(key), readLines(key)])
      const local = localAt(slots.filter((slot) => slot.name !== 'this'), lines, line, first, location.index)
      // It lives on that line, but has no value yet, or none any more.
      if (local === null) return null
      value = local
        ? (await ask('frameValues', (to) => to.id('object', thread).id('frame', id).int(1).int(local.slot).byte(local.signature.charCodeAt(0)), (from) => from.list(() => from.value())))[0]
        : await fieldValue(selfId, selfId ? await typeOf(selfId) : location.type, first)
    }
    for (const name of rest) {
      if (!value || value.value === null || isPrimitive(value.tag)) return null
      const object = value.value as Id
      if (value.tag === '[') {
        if (name !== 'length') return null
        value = { tag: 'I', value: await lengthOf(object) }
      } else value = await fieldValue(object, await typeOf(object), name)
    }
    return value ? show(chain.join('.'), value) : null
  }

  // --- Going on

  const resume = async (thread: Id): Promise<void> => {
    const pauses = paused.get(thread) ?? []
    paused.delete(thread)
    for (const suspend of pauses) await (suspend === Suspend.all ? resumeAll() : resumeThread(thread))
  }

  const step = async (thread: Id, kind: StepKind): Promise<void> => {
    const pauses = paused.get(thread)
    if (!pauses) throw new Error('the thread is not paused')
    const suspend = pauses.includes(Suspend.all) ? Suspend.all : Suspend.thread
    const passed = kind === 'into' ? PASSED : []
    await endStep(thread)
    const request = await ask(
      'setEvent',
      (to) =>
        passed.reduce(
          (all, pattern) => all.byte(6).string(pattern),
          to.byte(EventKind.step).byte(suspend).int(1 + passed.length).byte(10).id('object', thread).int(1).int(StepDepth[kind])
        ),
      (from) => from.int()
    )
    steps.set(thread, request)
    await resume(thread)
  }

  /** The JVM then drops every breakpoint, and resumes what they paused. */
  const detach = async (): Promise<void> => {
    await ask('dispose', (to) => to, () => undefined).catch(() => undefined)
    jdwp.close()
  }

  return { version, start: () => start(), addBreakpoints, removeBreakpoint, framesOf, variables, namesIn, children, read, resume, step, detach }
}
