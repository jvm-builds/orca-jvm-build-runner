// The debugger of the Debug tab and the Debug view: saved connections and breakpoints, the app it is connected to, and what is paused.
// What the variables hold stays in memory: it can be secret, so it is never saved or logged.
import type { OrcaWorkerApi } from 'orca/worker'
import {
  cleanConnection,
  type DebugListener,
  frameText,
  type BreakpointState,
  type CodeState,
  type Connection,
  type DebugState,
  type ObjectRef,
  type SavedBreakpoint,
  type ShownBreakpoint,
  type ShownFrame,
  type ShownThread,
  type StepKind,
  type Variable
} from '../core/debug'
import { classOf, filesNamed, filesOfFrame, isOtherCode, lineOfClass, offerFiles, parsePlace } from '../core/java-files'
import { findSource, type SourceId } from '../core/source-id'
import type { Worktree } from '../core/worktrees'
import { isDirectory } from '../core/tool-run'
import { createCell } from './cell'
import { attach, type Breakpoint, type DebugSession, type Frame, type Stop } from './debug-session'
import type { JavaFiles } from './java-files'
import { connectJdwp, listenJdwp, type IncomingJvm, type JdwpServer } from './jdwp-connection'
import type { Workspaces } from './workspace'

/** A thread paused for this long is pointed out: someone may be waiting for the app. */
const LONG_MS = 60_000
/** A step most often ends at once: its answer then shows the next line, with nothing in between. */
const STEP_MS = 400
/** Lines of code shown before and after the one that runs next. */
const AROUND = 2

type KeptConnection = Connection & { project: string }
type KeptBreakpoint = SavedBreakpoint & { root: string }
/** An app the debugger is connected to. Several can be: parts of one project often run in several servers. */
type Session = {
  /** Tells its threads and objects from those of the other apps, whose ids can be the same. */
  key: string
  connection: Connection
  worktree: Worktree
  /** Unset while it connects. */
  jvm?: DebugSession
  live: Map<string, { breakpoint: Breakpoint; state: BreakpointState }>
}
type Connected = Session & { jvm: DebugSession }
/** A run started in debug: its JVMs connect to the debugger, each as an app of its own. */
type Listener = { name: string; worktree: Worktree; server: JdwpServer; joined: number }
type Paused = {
  from: Connected
  stop: Stop
  /** The breakpoints that paused it, kept while they are muted or changed. */
  ids: string[]
  since: number
  frames: Frame[]
  shown: ShownFrame[]
  reminder: ReturnType<typeof setTimeout>
}

const isConnected = (one: Session): one is Connected => one.jvm !== undefined
const threadOf = ({ key }: Session, thread: string): string => `${key}:${thread}`

const keyOf = (root: string, path: string): string => `${root}/${path}`

const isObject = (raw: unknown): raw is Record<string, unknown> => typeof raw === 'object' && raw !== null
const asConnections = (raw: unknown): KeptConnection[] =>
  Array.isArray(raw)
    ? raw.filter(
        (one): one is KeptConnection =>
          isObject(one) && typeof one.id === 'string' && typeof one.name === 'string' && Number.isInteger(one.port) && typeof one.project === 'string'
      )
    : []
const asBreakpoints = (raw: unknown): KeptBreakpoint[] =>
  Array.isArray(raw)
    ? raw.filter(
        (one): one is KeptBreakpoint =>
          isObject(one) &&
          typeof one.id === 'string' &&
          typeof one.root === 'string' &&
          typeof one.path === 'string' &&
          typeof one.type === 'string' &&
          Number.isInteger(one.line) &&
          typeof one.on === 'boolean' &&
          (one.pause === 'thread' || one.pause === 'all')
      )
    : []

type Sources = {
  workspaces: Workspaces
  files: JavaFiles
  /** Shows a file of a worktree in Orca, at a line. */
  openFile: (root: string, path: string, line: number) => Promise<void>
  /** Shows it in the Debug view, which then asks for `code.state`. */
  openCode: (root: string, path: string) => Promise<void>
  notify: (title: string, body: string) => Promise<void>
  /** A breakpoint paused an app of the worktree the person is in. */
  stopped: () => Promise<void>
  /** After every change that did not come from a request of the panel. */
  changed: () => void
}

export type Debugger = ReturnType<typeof createDebugger>

export const createDebugger = (orca: OrcaWorkerApi, { workspaces, files, openFile, openCode, notify, stopped, changed }: Sources) => {
  const connections = createCell<KeptConnection[]>(orca, 'debugConnections', asConnections)
  const breakpoints = createCell<KeptBreakpoint[]>(orca, 'breakpoints', asBreakpoints)
  const sessions = new Set<Session>()
  /** By the id of their run. */
  const listeners = new Map<string, Listener>()
  /** The paused threads of every app, by `threadOf`. */
  const stops = new Map<string, Paused>()
  /** What the person looks at: one thread, of any app. */
  let current: ShownThread | null = null
  /** The thread that was told to step: the next stop of another one of its app does not take its place. */
  let stepping: string | null = null
  /** The file whose Debug view told it to: the person sees it already. */
  let seenIn: string | null = null
  let message: string | null = null
  /** Worktrees whose breakpoints are all muted. Not saved: one would wonder later why nothing stops. */
  const muted = new Set<string>()

  const failed = (what: string) => (error: unknown) => orca.log(`debugger: ${what} failed: ${String(error)}`)

  const connectedFrom = (root: string): Connected[] => [...sessions].filter(isConnected).filter(({ worktree }) => worktree.path === root)
  const namesOfWorktrees = (): string => [...new Set([...sessions].map(({ worktree }) => worktree.name))].join(' and ')
  const sessionOf = (connection: string): Session | undefined => [...sessions].find((one) => one.connection.id === connection)

  const focused = (): Promise<Worktree | null> => workspaces.place().then((place) => place.current, () => null)
  /** Whose breakpoints and connections are shown: where the person is, else where an app is connected from. */
  const worktreeNow = async (): Promise<Worktree | null> => (await focused()) ?? [...sessions][0]?.worktree ?? null

  const here = async (): Promise<Worktree> => {
    const worktree = await worktreeNow()
    if (!worktree) throw new Error('Open a workspace first.')
    return worktree
  }

  /** In several apps, the best it does in one of them: often only one has the class. */
  const stateOf = (id: string): BreakpointState | undefined => {
    const states = [...sessions].flatMap(({ live }) => live.get(id)?.state ?? [])
    return (['set', 'no-code', 'waiting'] as const).find((state) => states.includes(state))
  }
  const shownBreakpoint = ({ root: _root, ...one }: KeptBreakpoint): ShownBreakpoint => {
    const live = stateOf(one.id)
    return live ? { ...one, state: live } : one
  }

  const state = async (): Promise<DebugState> => {
    const worktree = await worktreeNow()
    const [allConnections, allBreakpoints] = await Promise.all([connections.get(), breakpoints.get()])
    const mine = allBreakpoints.filter(({ root }) => root === worktree?.path)
    const on = mine.filter((one) => one.on).length
    const isElsewhere = sessions.size > 0 && ![...sessions].some((one) => one.worktree.path === worktree?.path)
    return {
      worktree: worktree?.name ?? null,
      connections: allConnections.filter(({ project }) => project === worktree?.project).map(({ id, name, port }) => ({ id, name, port })),
      breakpoints: mine.map(shownBreakpoint),
      muted: muted.has(worktree?.path ?? ''),
      sessions: [...sessions].map(({ connection, jvm, worktree: from }) => ({
        connection, state: jvm ? 'connected' : 'connecting', from: from.path === worktree?.path ? null : from.name, java: jvm?.version ?? null
      })),
      elsewhere: isElsewhere && on ? { from: namesOfWorktrees(), breakpoints: on } : null,
      listening: [...listeners].map(([run, { name, server }]): DebugListener => ({
        run, name, port: server.port, apps: [...sessions].filter(({ connection }) => connection.id.startsWith(`${run}:`)).length
      })),
      stops: [...stops].map(([thread, { from, stop, ids, since, shown }]) => ({
        thread, threadName: stop.threadName, app: from.connection.name, place: shown[0] ? frameText(shown[0]) : '', since, breakpoints: ids
      })),
      current,
      message
    }
  }

  const idsOf = ({ live }: Session, stop: Stop): string[] => [...live].filter(([, { breakpoint }]) => stop.breakpoints.includes(breakpoint)).map(([id]) => id)

  /** Where the Debug views were last sent: the one of that file goes there. */
  let aimed: { key: string; line: number; id: number } | null = null
  let aims = 0
  const aim = (root: string, path: string, line: number): void => void (aimed = { key: keyOf(root, path), line, id: ++aims })

  const openPlace = async (root: string, path: string, line: number): Promise<void> => {
    try {
      await openCode(root, path)
    } catch (error) {
      // Better there than nowhere.
      orca.log(`debugger: ${String(error)}`)
      await openFile(root, path, line)
    }
  }

  /** Orca takes a second or two to show a file: during quick steps, only the last place is worth it. */
  let wanted: [root: string, path: string, line: number] | null = null
  let opening = false
  const goTo = async (...place: [string, string, number]): Promise<void> => {
    aim(...place)
    wanted = place
    if (opening) return
    opening = true
    try {
      while (wanted) {
        const next = wanted
        wanted = null
        await openPlace(...next)
      }
    } finally {
      opening = false
    }
  }

  // --- What is paused

  const shownFrames = async (root: string, frames: readonly Frame[]): Promise<ShownFrame[]> => {
    const paths = await files.list(root)
    // With the same class in several modules, the first one is as good a guess as any.
    return frames.map(({ type, method, line, file }) => ({ type, method, line, path: filesOfFrame(paths, type, file)[0] ?? null }))
  }

  const codeOf = ({ worktree }: Session, { path, line }: ShownFrame): ShownThread['code'] => {
    const text = path && line ? files.read(worktree.path, path) : null
    if (text === null || !line) return null
    const lines = text.split(/\r?\n/)
    const first = Math.max(1, line - AROUND)
    return line > lines.length ? null : { line: first, text: lines.slice(first - 1, line + AROUND) }
  }

  /** An object is asked for again later: its id then says in which app it is. */
  const withApp = ({ key }: Session, list: readonly Variable[]): Variable[] =>
    list.map((one) => (one.object ? { ...one, object: { ...one.object, id: `${key}:${one.object.id}` } } : one))

  /** Shows a line of the stack of a paused thread, and opens its file when the person asked, or looks at that worktree. */
  const show = async (thread: string, frame: number, open: boolean): Promise<void> => {
    const paused = stops.get(thread)
    const at = paused?.shown[frame]
    if (!paused || !at) return
    const { from, stop } = paused
    const [variables, names] = await Promise.all([from.jvm.variables(stop.thread, paused.frames[frame]!), from.jvm.namesIn(paused.frames[frame]!)])
    const { path: root, name: worktree } = from.worktree
    const text = at.path ? files.read(root, at.path) : null
    // It went on while its variables were read.
    if (stops.get(thread) !== paused) return
    current = {
      thread, worktree, frames: paused.shown, frame, variables: withApp(from, variables), code: codeOf(from, at), otherCode: text !== null && isOtherCode(text, at.method, names)
    }
    if (!at.path || !at.line) return
    if (open && seenIn !== keyOf(root, at.path)) void goTo(root, at.path, at.line).catch(failed('opening a file'))
    else aim(root, at.path, at.line)
  }

  const isLookedAt = async ({ worktree }: Session): Promise<boolean> => (await focused())?.path === worktree.path

  const remind = (from: Connected, place: string): Paused['reminder'] =>
    setTimeout(() => void notify(`⏸ ${place}`, `Still paused in ${from.connection.name}`).catch(failed('a notification')), LONG_MS)

  const onStop = async (from: Connected, stop: Stop): Promise<void> => {
    const ids = idsOf(from, stop)
    // A thread that is paused always shows, with what could be read of it: the app waits for the person.
    const frames = await from.jvm.framesOf(stop.thread).catch((error): Frame[] => (failed('reading a stack')(error), []))
    const shown = await shownFrames(from.worktree.path, frames)
    if (!sessions.has(from)) return
    const thread = threadOf(from, stop.thread)
    const place = shown[0] ? frameText(shown[0]) : stop.threadName
    clearTimeout(stops.get(thread)?.reminder)
    stops.set(thread, { from, stop, ids, since: Date.now(), frames, shown, reminder: remind(from, place) })
    const mine = stepping === thread
    // Not the end of a step: the person is at the debugger already.
    if (stop.reason === 'breakpoint' && (await isLookedAt(from))) void stopped().catch(failed('showing the Debug tab'))
    // A step over a call to another app only ends once that one answers: its stop is shown meanwhile.
    const isFree = !stepping?.startsWith(threadOf(from, ''))
    if (mine || (!current && isFree)) {
      const looked = await isLookedAt(from)
      await show(thread, 0, looked).catch((error) => {
        failed('reading the variables')(error)
        if (stops.has(thread)) message = `${place} is paused, but its variables could not be read: ${(error as Error).message}`
      })
      if (mine && stepping === thread) {
        stepping = null
        seenIn = null
      }
      if (!looked && !mine) await notify(`⏸ ${place}`, `Paused in ${from.connection.name}`).catch(failed('a notification'))
    }
    changed()
  }

  /** A thread goes on: what it showed is no longer true. */
  const left = (thread: string): void => {
    clearTimeout(stops.get(thread)?.reminder)
    stops.delete(thread)
    if (current?.thread === thread) current = null
  }

  /**
   * Has a paused thread go on. It leaves the list first, as it can stop again before the JVM answered; when the JVM did
   * not let it go, it is still paused, and is put back.
   */
  const goOn = async (thread: string, paused: Paused, how: () => Promise<unknown>): Promise<void> => {
    const looked = current?.thread === thread ? current : null
    left(thread)
    try {
      await how()
    } catch (error) {
      if (sessions.has(paused.from) && !stops.has(thread)) {
        stops.set(thread, { ...paused, reminder: remind(paused.from, paused.shown[0] ? frameText(paused.shown[0]) : paused.stop.threadName) })
        current ??= looked
      }
      throw error
    }
  }

  /** One that cannot go on does not keep the others. */
  const letGo = async (threads: readonly string[]): Promise<void> => {
    const problems: unknown[] = []
    for (const thread of threads) {
      const paused = stops.get(thread)
      if (paused) await goOn(thread, paused, () => paused.from.jvm.resume(paused.stop.thread)).catch((error) => problems.push(error))
    }
    await showNext()
    if (problems.length > 0) throw problems[0]
  }

  /** After a resume, the next paused thread takes its place. */
  const showNext = async (): Promise<void> => {
    const [next] = stops
    if (next && !current && !stepping) await show(next[0], 0, await isLookedAt(next[1].from))
  }

  /** The app goes on without the debugger. Answers whether it was still connected. */
  const drop = (from: Session, reason: string | null): boolean => {
    if (!sessions.delete(from)) return false
    for (const [thread, paused] of [...stops]) if (paused.from === from) left(thread)
    if (stepping?.startsWith(threadOf(from, ''))) {
      stepping = null
      seenIn = null
    }
    message = reason
    return true
  }

  /** The connection as a project has it: it is added there when none has its port. */
  const connectionIn = async (project: string, { name, port }: Connection): Promise<Connection> => {
    const isIt = (one: KeptConnection): boolean => one.project === project && one.port === port
    const list = await connections.update((all) => (all.some(isIt) ? all : [...all, { id: crypto.randomUUID(), project, name, port }]))
    const { project: _project, ...found } = list.find(isIt)!
    return found
  }

  // --- Breakpoints

  const setLive = async (from: Connected, list: readonly SavedBreakpoint[]): Promise<void> => {
    if (muted.has(from.worktree.path)) return
    const added = list.filter(({ id }) => !from.live.has(id)).map(({ id, type, line, pause }) => ({ id, breakpoint: { type, line, pause } satisfies Breakpoint }))
    for (const { id, breakpoint } of added) from.live.set(id, { breakpoint, state: 'waiting' })
    const states = await from.jvm.addBreakpoints(added.map(({ breakpoint }) => breakpoint))
    added.forEach(({ breakpoint }, at) => {
      const one = [...from.live.values()].find((each) => each.breakpoint === breakpoint)
      // Its class can have been loaded since.
      if (one && one.state === 'waiting') one.state = states[at]!
    })
  }

  const unsetIn = async (from: Session, id: string): Promise<void> => {
    const one = from.live.get(id)
    if (!one) return
    from.live.delete(id)
    await from.jvm?.removeBreakpoint(one.breakpoint)
  }
  const unsetLive = async (id: string): Promise<void> => void (await Promise.all([...sessions].map((from) => unsetIn(from, id))))

  const setBreakpoint = async (id: string, change: Partial<Pick<SavedBreakpoint, 'on' | 'pause'>>): Promise<void> => {
    const now = (await breakpoints.update((list) => list.map((one) => (one.id === id ? { ...one, ...change } : one)))).find((one) => one.id === id)
    if (!now) return
    await unsetLive(id)
    if (now.on) await Promise.all(connectedFrom(now.root).map((from) => setLive(from, [now])))
  }

  /** The breakpoints of a worktree that should stop it. */
  const setAllLive = async (from: Connected): Promise<void> =>
    setLive(from, (await breakpoints.get()).filter((one) => one.root === from.worktree.path && one.on))

  const addAt = async (root: string, path: string, line: number): Promise<void> => {
    const source = files.read(root, path)
    if (source === null) throw new Error(`Could not read ${path}.`)
    if (line < 1 || line > source.split('\n').length) throw new Error(`${path} has no line ${line}.`)
    const same = (await breakpoints.get()).find((one) => one.root === root && one.path === path && one.line === line)
    if (same) return setBreakpoint(same.id, { on: true })
    const added: KeptBreakpoint = { id: crypto.randomUUID(), root, path, line, type: classOf(path, source), on: true, pause: 'thread' }
    await breakpoints.update((list) => [...list, added])
    await Promise.all(connectedFrom(root).map((from) => setLive(from, [added])))
  }

  /** The one file that a typed name means. */
  const fileNamed = async (root: string, name: string): Promise<string> => {
    const find = async (fresh: boolean): Promise<string[]> => filesNamed(await files.list(root, fresh), name)
    let found = await find(false)
    // It can be a new file.
    if (!found.length) found = await find(true)
    if (!found.length) throw new Error(`There is no ${name}.java in this worktree.`)
    if (found.length > 1) throw new Error(`${found.length} files have that name: pick one in the list, or type more of its path.`)
    return found[0]!
  }

  /** One that is deleted cannot be turned off any more. */
  const forget = async (id: string): Promise<void> => {
    for (const paused of stops.values()) paused.ids = paused.ids.filter((one) => one !== id)
    await unsetLive(id)
  }

  const removeBreakpoint = async (id: string): Promise<void> => {
    await breakpoints.update((list) => list.filter((one) => one.id !== id))
    await forget(id)
  }

  /** Adds a breakpoint, or removes the one that is there. */
  const toggleAt = async (root: string, path: string, line: number): Promise<void> => {
    if (!(await files.list(root)).includes(path) && !(await files.list(root, true)).includes(path)) throw new Error(`${path} is not a file of this worktree.`)
    const there = (await breakpoints.get()).find((one) => one.root === root && one.path === path && one.line === line)
    await (there ? removeBreakpoint(there.id) : addAt(root, path, line))
  }

  const codeState = async (root: string, path: string): Promise<CodeState> => {
    const key = keyOf(root, path)
    const mine = current && stops.get(current.thread)?.from.worktree.path === root ? current : null
    const frame = mine?.frames[mine.frame]
    const isHere = frame?.path === path
    return {
      root,
      path,
      breakpoints: (await breakpoints.get()).filter((one) => one.root === root && one.path === path).map(shownBreakpoint),
      muted: muted.has(root),
      thread: mine?.thread ?? null,
      here: isHere ? frame.line : null,
      top: mine?.frame === 0,
      otherCode: isHere && mine!.otherCode,
      connectedFrom: sessions.size && ![...sessions].some(({ worktree }) => worktree.path === root) ? namesOfWorktrees() : null,
      reveal: aimed?.key === key ? { line: aimed.line, id: aimed.id } : null
    }
  }

  /** Connects to an app, sets its breakpoints, then lets it run. */
  const adopt = async (connection: Connection, worktree: Worktree, open: IncomingJvm): Promise<void> => {
    const mine: Session = { key: crypto.randomUUID().slice(0, 8), connection, worktree, live: new Map() }
    sessions.add(mine)
    message = null
    changed()
    try {
      const jvm = await attach(open, {
        onStop: (stop) => void (isConnected(mine) && onStop(mine, stop).catch(failed('showing a stop'))),
        onBreakpoint: (breakpoint, now) => {
          for (const one of mine.live.values()) if (one.breakpoint === breakpoint) one.state = now
          changed()
        },
        onClose: (reason) => {
          if (!drop(mine, `Disconnected from ${mine.connection.name}: ${reason}.`)) return
          void showNext().catch(failed('showing a stop')).then(changed)
        },
        log: (text) => orca.log(text)
      })
      // Disconnected while it connected.
      if (!sessions.has(mine)) return void (await jvm.detach())
      mine.jvm = jvm
      // The files are listed before something stops: the first stop then shows at once.
      void files.list(mine.worktree.path, true).catch(failed('listing the Java files'))
      if (isConnected(mine)) await setAllLive(mine)
      jvm.start()
    } catch (error) {
      await mine.jvm?.detach()
      // Disconnected while it connected: nobody waits for it.
      if (!drop(mine, null)) return
      changed()
      throw new Error(`Could not connect to ${connection.name}: ${(error as Error).message}.`)
    }
  }

  /** A JVM of a run connected: it is an app of its own, named after the run, the second one "(2)" and so on. */
  const joined = (run: string, listener: Listener, open: IncomingJvm): void => {
    const nth = ++listener.joined
    const connection = { id: `${run}:${nth}`, name: nth === 1 ? listener.name : `${listener.name} (${nth})`, port: listener.server.port }
    void adopt(connection, listener.worktree, open).catch((error) => {
      message = (error as Error).message
      orca.log(`debugger: ${message}`)
      changed()
    })
  }

  return {
    state,
    codeState,
    toggleAt,

    /**
     * Listens for the JVMs of a run started in debug, on `port` when it is free, else on another one: answers with it.
     * Its apps are connected from `worktree`, where it runs.
     */
    listen: async (run: string, name: string, worktree: Worktree, port = 0): Promise<number> => {
      const known = listeners.get(run)
      if (known) return known.server.port
      let listener: Listener | null = null
      const waiting: IncomingJvm[] = []
      const server = await listenJdwp(port, (open) => (listener ? joined(run, listener, open) : waiting.push(open)))
      listener = { name, worktree, server, joined: 0 }
      listeners.set(run, listener)
      message = null
      for (const open of waiting) joined(run, listener, open)
      changed()
      return server.port
    },
    /**
     * The run ended: no other JVM of it will connect. Those connected stay so until they end. Answers whether none ever
     * connected.
     */
    unlisten: (run: string): boolean => {
      const listener = listeners.get(run)
      if (!listener) return false
      listener.server.close()
      listeners.delete(run)
      changed()
      return listener.joined === 0
    },
    /** The runs that listen. */
    listening: (): string[] => [...listeners.keys()],
    /** Says it in the Debug tab. */
    tell: (text: string): void => {
      message = text
      changed()
    },

    /** The file a Debug view shows, in the worktree the person looks at. */
    openedCode: async (id: SourceId): Promise<CodeState | null> => {
      const worktree = await focused()
      if (!worktree) return null
      const root = worktree.path
      const start = `${root}/`
      const opened = aimed?.key.startsWith(start) ? aimed.key.slice(start.length) : null
      const find = async (fresh: boolean): Promise<string | null> => findSource(await files.list(root, fresh), id, (path) => files.read(root, path), opened)
      const path = (await find(false)) ?? (await find(true))
      return path ? codeState(root, path) : null
    },

    muteBreakpoints: async (on: boolean): Promise<void> => {
      const { path: root } = await here()
      if (on) muted.add(root)
      else muted.delete(root)
      for (const from of connectedFrom(root)) {
        if (on) for (const id of [...from.live.keys()]) await unsetIn(from, id)
        else await setAllLive(from)
      }
    },
    removeBreakpoints: async (): Promise<void> => {
      const { path: root } = await here()
      const gone = (await breakpoints.get()).filter((one) => one.root === root)
      await breakpoints.update((list) => list.filter((one) => one.root !== root))
      for (const { id } of gone) await forget(id)
    },

    saveConnection: async ({ id, name, port }: { id?: string; name: string; port: string }): Promise<void> => {
      const clean = cleanConnection({ name, port })
      const { project } = await here()
      if (id && sessionOf(id)) throw new Error('Disconnect first.')
      await connections.update((list) =>
        id ? list.map((one) => (one.id === id ? { ...one, ...clean } : one)) : [...list, { id: crypto.randomUUID(), project, ...clean }]
      )
    },
    removeConnection: async (id: string): Promise<void> => {
      if (sessionOf(id)) throw new Error('Disconnect first.')
      await connections.update((list) => list.filter((one) => one.id !== id))
    },

    /** The apps that are connected already stay so. */
    connect: async (id: string): Promise<void> => {
      const worktree = await here()
      const connection = (await connections.get()).find((one) => one.id === id)
      if (!connection || sessionOf(id)) return
      const { name, port } = connection
      const same = [...sessions].find((one) => one.connection.port === port)
      // An app takes one debugger at a time.
      if (same) throw new Error(`${same.connection.name} has the same port, and is connected already.`)
      await adopt({ id, name, port }, worktree, (listeners) => connectJdwp(port, listeners))
    },
    disconnect: async (id: string): Promise<void> => {
      const from = sessionOf(id)
      if (!from) return
      drop(from, null)
      await from.jvm?.detach()
      await showNext()
    },

    /** Every app goes on from the worktree the person looks at. What is paused stays paused, and is shown with the files of that one. */
    useWorktree: async (): Promise<void> => {
      const worktree = await focused()
      if (!worktree) return
      seenIn = null
      for (const from of [...sessions].filter((one) => one.worktree.path !== worktree.path)) {
        for (const id of [...from.live.keys()]) await unsetIn(from, id)
        // Another project has connections of its own: without this one, the person could not connect from there again.
        if (worktree.project !== from.worktree.project) from.connection = await connectionIn(worktree.project, from.connection)
        from.worktree = worktree
        if (isConnected(from)) await setAllLive(from)
        for (const paused of stops.values()) {
          if (paused.from !== from) continue
          // Its breakpoint is one of the other worktree.
          paused.ids = []
          paused.shown = await shownFrames(worktree.path, paused.frames)
        }
      }
      if (current) await show(current.thread, current.frame, true)
    },

    /** The files a typed name can mean. */
    offer: async (text: string): Promise<string[]> => offerFiles(await files.list((await here()).path), text),
    /** `text`: `OrderService:42`, or the path of a file and a line. */
    addBreakpoint: async (text: string): Promise<void> => {
      const place = parsePlace(text)
      if (!place) throw new Error('Type a class and a line, such as UserService:42.')
      const { path: root } = await here()
      await addAt(root, await fileNamed(root, place.name), place.line)
    },
    /** `text`: `OrderService`, with or without a colon, or the path of a file. Shows it where its class starts, to click next to a line. */
    openClass: async (text: string): Promise<void> => {
      // With any line, it is read as a breakpoint is.
      const place = parsePlace(`${text.trim().replace(/:$/, '')}:1`)
      if (!place || place.name.includes(':')) throw new Error('Type a class to open it, or a class and a line, such as UserService:42.')
      const { path: root } = await here()
      const path = await fileNamed(root, place.name)
      await goTo(root, path, lineOfClass(path, files.read(root, path) ?? ''))
    },
    setBreakpoint,
    removeBreakpoint,
    /** Shows the line of a breakpoint. */
    openBreakpoint: async (id: string): Promise<void> => {
      const one = (await breakpoints.get()).find((each) => each.id === id)
      if (one) await goTo(one.root, one.path, one.line)
    },

    select: async (thread: string, frame: number): Promise<void> => {
      stepping = null
      seenIn = null
      await show(thread, frame, true)
    },
    children: async ({ id, tag }: ObjectRef): Promise<Variable[]> => {
      const from = [...sessions].filter(isConnected).find(({ key }) => id.startsWith(`${key}:`))
      if (!from) throw new Error('The debugger is not connected.')
      return withApp(from, await from.jvm.children({ id: id.slice(from.key.length + 1), tag }))
    },
    /**
     * What a chain of names pointed at in a Debug view holds: only in the file of the line of the stack shown, while its
     * thread is paused. Null when it is not a value there, or it cannot be read.
     */
    hover: async (root: string, path: string, line: number, chain: readonly string[]): Promise<Variable | null> => {
      const looked = current
      const paused = looked ? stops.get(looked.thread) : undefined
      if (!looked || !paused || paused.from.worktree.path !== root || paused.shown[looked.frame]?.path !== path) return null
      const frame = paused.frames[looked.frame]
      if (!frame) return null
      const found = await paused.from.jvm.read(paused.stop.thread, frame, chain, line).catch(() => null)
      // It went on while it was read.
      if (!found || stops.get(looked.thread) !== paused) return null
      return withApp(paused.from, [found])[0]!
    },
    /** Lets one thread go on, or all that are paused, in every app. */
    resume: async (thread: string | null): Promise<void> => {
      stepping = null
      seenIn = null
      await letGo(thread ? [thread] : [...stops.keys()])
    },
    step: async (thread: string, kind: StepKind, seen?: { root: string; path: string }): Promise<void> => {
      const paused = stops.get(thread)
      if (!paused) return
      stepping = thread
      seenIn = seen ? keyOf(seen.root, seen.path) : null
      try {
        await goOn(thread, paused, () => paused.from.jvm.step(paused.stop.thread, kind))
      } catch (error) {
        stepping = null
        seenIn = null
        throw error
      }
      for (const until = Date.now() + STEP_MS; stepping === thread && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 5))
    },
    /**
     * Forgets the breakpoints of worktrees that were deleted: Orca no longer lists them, and their folder is gone. Never
     * when Orca lists none, or when the drive they were on is not there.
     */
    forgetWorktrees: async (): Promise<void> => {
      const listed = new Set((await workspaces.all()).map(({ path }) => path))
      if (listed.size === 0) return
      const isGone = (root: string): boolean => !listed.has(root) && !isDirectory(root) && isDirectory(/^[a-z]:/i.test(root) ? `${root.slice(0, 2)}/` : '/')
      const gone = new Set((await breakpoints.get()).map(({ root }) => root).filter(isGone))
      if (gone.size > 0) await breakpoints.update((list) => list.filter(({ root }) => !gone.has(root)))
    },
    /** The thread the person looks at: what the plugin's commands act on. */
    currentThread: (): string | null => current?.thread ?? null,
    /** Turns off the breakpoints that paused a thread, and lets go every thread they paused. */
    skip: async (thread: string): Promise<void> => {
      const paused = stops.get(thread)
      if (!paused) return
      const { ids } = paused
      const threads = [...stops].filter(([one, each]) => one === thread || each.ids.some((id) => ids.includes(id))).map(([one]) => one)
      for (const id of ids) await setBreakpoint(id, { on: false })
      await letGo(threads)
    },

    /** The apps go on without their debugger. */
    close: async (): Promise<void> => {
      for (const { server } of listeners.values()) server.close()
      listeners.clear()
      const all = [...sessions]
      for (const from of all) drop(from, null)
      await Promise.all([...all.map((from) => from.jvm?.detach()), connections.flush(), breakpoints.flush()])
    }
  }
}
