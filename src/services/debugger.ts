// The debugger of the Debug tab: saved connections and breakpoints, the app it is connected to, and what is paused.
// What the variables hold stays in memory: it can be secret, so it is never saved or logged.
import type { OrcaWorkerApi } from 'orca/worker'
import {
  cleanConnection,
  frameText,
  type BreakpointState,
  type Connection,
  type DebugState,
  type ObjectRef,
  type SavedBreakpoint,
  type ShownFrame,
  type ShownThread,
  type StepKind,
  type Variable
} from '../core/debug'
import { classOf, filesNamed, filesOfFrame, isOtherCode, offerFiles, parsePlace } from '../core/java-files'
import type { Worktree } from '../core/worktrees'
import { createCell } from './cell'
import { attach, type Breakpoint, type DebugSession, type Frame, type Stop } from './debug-session'
import type { JavaFiles } from './java-files'
import type { Workspaces } from './workspace'

/** A thread paused for this long is pointed out: someone may be waiting for the app. */
const LONG_MS = 60_000
/** A step most often ends at once: its answer then shows the next line, with nothing in between. */
const STEP_MS = 400
/** Lines of code shown before and after the one that runs next. */
const AROUND = 2

type KeptConnection = Connection & { project: string }
type KeptBreakpoint = SavedBreakpoint & { root: string }
type Session = {
  connection: Connection
  worktree: Worktree
  /** Unset while it connects. */
  jvm?: DebugSession
  live: Map<string, { breakpoint: Breakpoint; state: BreakpointState }>
  stops: Map<string, { stop: Stop; since: number; frames: Frame[]; shown: ShownFrame[]; reminder: ReturnType<typeof setTimeout> }>
  current: ShownThread | null
  /** The thread that was told to step: the next stop of another one does not take its place. */
  stepping: string | null
}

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
  notify: (title: string, body: string) => Promise<void>
  /** After every change that did not come from a request of the panel. */
  changed: () => void
}

export type Debugger = ReturnType<typeof createDebugger>

export const createDebugger = (orca: OrcaWorkerApi, { workspaces, files, openFile, notify, changed }: Sources) => {
  const connections = createCell<KeptConnection[]>(orca, 'debugConnections', asConnections)
  const breakpoints = createCell<KeptBreakpoint[]>(orca, 'breakpoints', asBreakpoints)
  let session: Session | null = null
  let message: string | null = null

  const failed = (what: string) => (error: unknown) => orca.log(`debugger: ${what} failed: ${String(error)}`)

  /** Whose breakpoints are shown: the connected worktree stays while the person looks at another. */
  const worktreeNow = async (): Promise<Worktree | null> => session?.worktree ?? (await workspaces.place()).current

  const here = async (): Promise<Worktree> => {
    const worktree = await worktreeNow()
    if (!worktree) throw new Error('Open a workspace first.')
    return worktree
  }

  const state = async (): Promise<DebugState> => {
    const worktree = await worktreeNow().catch(() => null)
    const [allConnections, allBreakpoints] = await Promise.all([connections.get(), breakpoints.get()])
    return {
      worktree: worktree?.name ?? null,
      connections: allConnections.filter(({ project }) => project === worktree?.project).map(({ id, name, port }) => ({ id, name, port })),
      breakpoints: allBreakpoints
        .filter(({ root }) => root === worktree?.path)
        .map(({ root: _root, ...one }) => ({ ...one, ...(session?.live.has(one.id) ? { state: session.live.get(one.id)!.state } : {}) })),
      session: session && {
        connection: session.connection, state: session.jvm ? 'connected' : 'connecting', worktree: session.worktree.name, java: session.jvm?.version ?? null
      },
      stops: [...(session?.stops.values() ?? [])].map(({ stop, since, shown }) => ({
        thread: stop.thread, threadName: stop.threadName, place: shown[0] ? frameText(shown[0]) : '', since, breakpoints: idsOf(stop)
      })),
      current: session?.current ?? null,
      message
    }
  }

  const idsOf = (stop: Stop): string[] =>
    [...(session?.live ?? [])].filter(([, { breakpoint }]) => stop.breakpoints.includes(breakpoint)).map(([id]) => id)

  /** Orca takes a second or two to show a file: during quick steps, only the last place is worth it. */
  let wanted: [root: string, path: string, line: number] | null = null
  let opening = false
  const goTo = async (...place: [string, string, number]): Promise<void> => {
    wanted = place
    if (opening) return
    opening = true
    try {
      while (wanted) {
        const next = wanted
        wanted = null
        await openFile(...next)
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

  /** Shows a line of the stack of a paused thread, and opens its file when the person asked, or looks at that worktree. */
  const show = async (from: Session, thread: string, frame: number, open: boolean): Promise<void> => {
    const paused = from.stops.get(thread)
    const at = paused?.shown[frame]
    if (!paused || !at || !from.jvm) return
    const [variables, names] = await Promise.all([from.jvm.variables(thread, paused.frames[frame]!), from.jvm.namesIn(paused.frames[frame]!)])
    const text = at.path ? files.read(from.worktree.path, at.path) : null
    // It went on while its variables were read.
    if (session !== from || from.stops.get(thread) !== paused) return
    from.current = { thread, frames: paused.shown, frame, variables, code: codeOf(from, at), otherCode: text !== null && isOtherCode(text, at.method, names) }
    if (open && at.path && at.line) void goTo(from.worktree.path, at.path, at.line).catch(failed('opening a file'))
  }

  const isLookedAt = async ({ worktree }: Session): Promise<boolean> => {
    const { current } = await workspaces.place()
    return current?.path === worktree.path
  }

  const onStop = async (from: Session, stop: Stop): Promise<void> => {
    const frames = await from.jvm!.framesOf(stop.thread)
    const shown = await shownFrames(from.worktree.path, frames)
    if (session !== from) return
    const place = shown[0] ? frameText(shown[0]) : stop.threadName
    const reminder = setTimeout(() => {
      if (session === from) void notify(`⏸ ${place}`, `Still paused in ${from.connection.name}`).catch(failed('a notification'))
    }, LONG_MS)
    clearTimeout(from.stops.get(stop.thread)?.reminder)
    from.stops.set(stop.thread, { stop, since: Date.now(), frames, shown, reminder })
    const mine = from.stepping === stop.thread
    if (mine || (!from.current && !from.stepping)) {
      const looked = await isLookedAt(from).catch(() => false)
      await show(from, stop.thread, 0, looked)
      if (mine && from.stepping === stop.thread) from.stepping = null
      if (!looked && !mine) await notify(`⏸ ${place}`, `Paused in ${from.connection.name}`).catch(failed('a notification'))
    }
    changed()
  }

  /** A thread goes on: what it showed is no longer true. */
  const left = (from: Session, thread: string): void => {
    clearTimeout(from.stops.get(thread)?.reminder)
    from.stops.delete(thread)
    if (from.current?.thread === thread) from.current = null
  }

  /** After a resume, the next paused thread takes its place. */
  const showNext = async (from: Session): Promise<void> => {
    const [next] = from.stops.keys()
    if (next && !from.current && !from.stepping) await show(from, next, 0, true)
  }

  const connected = (): Session & { jvm: DebugSession } => {
    if (!session?.jvm) throw new Error('The debugger is not connected.')
    return session as Session & { jvm: DebugSession }
  }

  const drop = (from: Session, reason: string | null): void => {
    for (const { reminder } of from.stops.values()) clearTimeout(reminder)
    if (session !== from) return
    session = null
    message = reason
  }

  // --- Breakpoints

  const setLive = async (from: Session & { jvm: DebugSession }, list: readonly SavedBreakpoint[]): Promise<void> => {
    const added = list.filter(({ id }) => !from.live.has(id)).map(({ id, type, line, pause }) => ({ id, breakpoint: { type, line, pause } satisfies Breakpoint }))
    for (const { id, breakpoint } of added) from.live.set(id, { breakpoint, state: 'waiting' })
    const states = await from.jvm.addBreakpoints(added.map(({ breakpoint }) => breakpoint))
    added.forEach(({ breakpoint }, at) => {
      const one = [...from.live.values()].find((each) => each.breakpoint === breakpoint)
      // Its class can have been loaded since.
      if (one && one.state === 'waiting') one.state = states[at]!
    })
  }

  const unsetLive = async (id: string): Promise<void> => {
    const one = session?.live.get(id)
    if (!one) return
    session?.live.delete(id)
    await session?.jvm?.removeBreakpoint(one.breakpoint)
  }

  const setBreakpoint = async (id: string, change: Partial<Pick<SavedBreakpoint, 'on' | 'pause'>>): Promise<void> => {
    const now = (await breakpoints.update((list) => list.map((one) => (one.id === id ? { ...one, ...change } : one)))).find((one) => one.id === id)
    if (!now || session?.worktree.path !== now.root) return
    await unsetLive(id)
    if (now.on && session?.jvm) await setLive(connected(), [now])
  }

  return {
    state,

    saveConnection: async ({ id, name, port }: { id?: string; name: string; port: string }): Promise<void> => {
      const clean = cleanConnection({ name, port })
      const { project } = await here()
      if (id && session?.connection.id === id) throw new Error('Disconnect first.')
      await connections.update((list) =>
        id ? list.map((one) => (one.id === id ? { ...one, ...clean } : one)) : [...list, { id: crypto.randomUUID(), project, ...clean }]
      )
    },
    removeConnection: async (id: string): Promise<void> => {
      if (session?.connection.id === id) throw new Error('Disconnect first.')
      await connections.update((list) => list.filter((one) => one.id !== id))
    },

    connect: async (id: string): Promise<void> => {
      if (session) return
      const worktree = await here()
      const connection = (await connections.get()).find((one) => one.id === id)
      if (!connection || session) return
      const { name, port } = connection
      const mine: Session = { connection: { id, name, port }, worktree, live: new Map(), stops: new Map(), current: null, stepping: null }
      session = mine
      message = null
      changed()
      try {
        const jvm = await attach(port, {
          onStop: (stop) => void onStop(mine, stop).catch(failed('showing a stop')),
          onBreakpoint: (breakpoint, now) => {
            for (const one of mine.live.values()) if (one.breakpoint === breakpoint) one.state = now
            changed()
          },
          onClose: (reason) => {
            if (session !== mine) return
            drop(mine, `Disconnected from ${name}: ${reason}.`)
            changed()
          },
          log: (text) => orca.log(text)
        })
        // Disconnected while it connected.
        if (session !== mine) return void (await jvm.detach())
        mine.jvm = jvm
        // The files are listed before something stops: the first stop then shows at once.
        void files.list(worktree.path, true).catch(failed('listing the Java files'))
        await setLive(mine as Session & { jvm: DebugSession }, (await breakpoints.get()).filter((one) => one.root === worktree.path && one.on))
        jvm.start()
      } catch (error) {
        await mine.jvm?.detach()
        drop(mine, null)
        changed()
        throw new Error(`Could not connect to ${name}: ${(error as Error).message}.`)
      }
    },
    disconnect: async (): Promise<void> => {
      const from = session
      if (!from) return
      drop(from, null)
      await from.jvm?.detach()
    },

    /** The files a typed name can mean. */
    offer: async (text: string): Promise<string[]> => offerFiles(await files.list((await here()).path), text),
    /** `text`: `OrderService:42`, or the path of a file and a line. */
    addBreakpoint: async (text: string): Promise<void> => {
      const place = parsePlace(text)
      if (!place) throw new Error('Type a class and a line, such as OrderService:42.')
      const { path: root } = await here()
      const find = async (fresh: boolean): Promise<string[]> => filesNamed(await files.list(root, fresh), place.name)
      let found = await find(false)
      // It can be a new file.
      if (!found.length) found = await find(true)
      if (!found.length) throw new Error(`There is no ${place.name}.java in this worktree.`)
      if (found.length > 1) throw new Error(`${found.length} files have that name: pick one in the list, or type more of its path.`)
      const path = found[0]!
      const source = files.read(root, path)
      if (source === null) throw new Error(`Could not read ${path}.`)
      if (place.line > source.split('\n').length) throw new Error(`${path} has no line ${place.line}.`)
      const added: KeptBreakpoint = { id: crypto.randomUUID(), root, path, line: place.line, type: classOf(path, source), on: true, pause: 'thread' }
      const same = (await breakpoints.get()).find((one) => one.root === root && one.path === path && one.line === place.line)
      if (same) return setBreakpoint(same.id, { on: true })
      await breakpoints.update((list) => [...list, added])
      if (session?.jvm && session.worktree.path === root) await setLive(connected(), [added])
    },
    setBreakpoint,
    removeBreakpoint: async (id: string): Promise<void> => {
      await breakpoints.update((list) => list.filter((one) => one.id !== id))
      await unsetLive(id)
    },
    /** Shows the line of a breakpoint. */
    openBreakpoint: async (id: string): Promise<void> => {
      const one = (await breakpoints.get()).find((each) => each.id === id)
      if (one) await goTo(one.root, one.path, one.line)
    },

    select: async (thread: string, frame: number): Promise<void> => {
      const from = connected()
      from.stepping = null
      await show(from, thread, frame, true)
    },
    children: async (object: ObjectRef): Promise<Variable[]> => connected().jvm.children(object),
    /** Lets one thread go on, or all that are paused. */
    resume: async (thread: string | null): Promise<void> => {
      const from = connected()
      from.stepping = null
      for (const one of thread ? [thread] : [...from.stops.keys()]) {
        left(from, one)
        await from.jvm.resume(one)
      }
      await showNext(from)
    },
    step: async (thread: string, kind: StepKind): Promise<void> => {
      const from = connected()
      if (!from.stops.has(thread)) return
      left(from, thread)
      from.stepping = thread
      try {
        await from.jvm.step(thread, kind)
      } catch (error) {
        from.stepping = null
        throw error
      }
      for (const until = Date.now() + STEP_MS; from.stepping === thread && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 5))
    },
    /** Turns off the breakpoints that paused a thread, and lets go every thread they paused. */
    skip: async (thread: string): Promise<void> => {
      const from = connected()
      const paused = from.stops.get(thread)
      if (!paused) return
      const ids = idsOf(paused.stop)
      const threads = [...from.stops].filter(([one, { stop }]) => one === thread || idsOf(stop).some((id) => ids.includes(id))).map(([one]) => one)
      for (const id of ids) await setBreakpoint(id, { on: false })
      for (const one of threads) {
        left(from, one)
        await from.jvm.resume(one)
      }
      await showNext(from)
    },

    /** The app goes on without its debugger. */
    close: async (): Promise<void> => {
      const from = session
      if (from) drop(from, null)
      await Promise.all([from?.jvm?.detach(), connections.flush(), breakpoints.flush()])
    }
  }
}
