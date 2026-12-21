// What the Debug tab shows: the worker makes it, the panel draws it. All plain JSON, and pure logic.
import type { StepKind } from './jdwp'
import { bareName } from './languages'

/** `waiting`: the app has not loaded the class yet. `no-code`: it has, and nothing runs on that line. */
export type BreakpointState = 'set' | 'waiting' | 'no-code'

/** An object of the app, only known while the debugger is connected. */
export type ObjectRef = { id: string; tag: string }
/** `object` when it can be opened. */
export type Variable = { name: string; type: string; text: string; object?: ObjectRef }

/** An app that listens for a debugger on this computer. Shared by the worktrees of a project. */
export type Connection = { id: string; name: string; port: number }

/** A breakpoint belongs to one worktree: its line is another one on another branch. */
export type SavedBreakpoint = {
  id: string
  /** The file, from the worktree's folder. */
  path: string
  line: number
  /** The class of the file. */
  type: string
  on: boolean
  /** What stops: the thread that gets there, or the whole app. */
  pause: 'thread' | 'all'
}

/** `state`: what the app made of it, while the debugger is connected and the breakpoint is on. */
export type ShownBreakpoint = SavedBreakpoint & { state?: BreakpointState }

/** A line of the stack. `path` when the file is in the worktree. */
export type ShownFrame = { type: string; method: string; line: number | null; path: string | null }

/** `thread`: one of all the connected apps. `app`: the name of its connection. */
export type ShownStop = { thread: string; threadName: string; app: string; place: string; since: number; breakpoints: string[] }

/** What the person looks at. */
export type ShownThread = {
  thread: string
  /** Where its app was connected from: its files are read there. */
  worktree: string
  frames: ShownFrame[]
  /** The chosen line of the stack. */
  frame: number
  variables: Variable[]
  /** The code around it. `line` is the number of the first one. */
  code: { line: number; text: string[] } | null
  /** The app runs other code than the file in the worktree: its lines and names do not match. */
  otherCode: boolean
}

/** `from`: the worktree it was connected from, when the person is in another one. */
export type DebugSessionInfo = { connection: Connection; state: 'connecting' | 'connected'; from: string | null; java: string | null }

export type DebugState = {
  /** Whose breakpoints and connections these are: the one the person is in. */
  worktree: string | null
  connections: Connection[]
  breakpoints: ShownBreakpoint[]
  /** No breakpoint stops anything, whether it is on or off. Forgotten when Orca closes. */
  muted: boolean
  /** The connected apps. */
  sessions: DebugSessionInfo[]
  /** When every app was connected from other worktrees, and this one has breakpoints that are on: those do not stop. */
  elsewhere: { from: string; breakpoints: number } | null
  /** The runs started in debug, in every worktree. */
  listening: DebugListener[]
  stops: ShownStop[]
  current: ShownThread | null
  /** Why the last session ended, or could not start. */
  message: string | null
}

export type { StepKind }

/** What the Debug view of a file shows over its code. */
export type CodeState = {
  root: string
  /** From the worktree's folder. */
  path: string
  breakpoints: ShownBreakpoint[]
  muted: boolean
  /** The paused thread the person looks at, in any file. */
  thread: string | null
  /** Its line, when the chosen line of the stack is in this file. */
  here: number | null
  /** That line runs next: it is not one further down the stack. */
  top: boolean
  otherCode: boolean
  /** The worktree the debugger is connected from, when it is not that of this file: nothing stops here. */
  connectedFrom: string | null
  /** Where to go: a new `id` each time. */
  reveal: { line: number; id: number } | null
}

/** `OrderService.total:42`, as a stack shows it: the class without its package. */
export const frameText = ({ type, method, line }: Pick<ShownFrame, 'type' | 'method' | 'line'>): string =>
  `${type.slice(type.lastIndexOf('.') + 1)}.${method}${line === null ? '' : `:${line}`}`

/** `OrderService:42`. */
export const breakpointText = ({ path, line }: Pick<SavedBreakpoint, 'path' | 'line'>): string =>
  `${bareName(path)}:${line}`

const MAX_NAME = 80
/** The one most tools take. */
const DEFAULT_PORT = 5005

/** Null when it is no port. */
const portOf = (typed: string | number): number | null => {
  const number = Number(String(typed).trim().replace(/^localhost:|^127\.0\.0\.1:/, ''))
  return Number.isInteger(number) && number >= 1 && number <= 65_535 ? number : null
}

/** What `java` needs to listen for a debugger, on this computer only. Every version since Java 5 reads it. `wait`: nothing runs before one connects. */
export const debugArgument = (port: string, wait: boolean): string =>
  `-agentlib:jdwp=transport=dt_socket,server=y,suspend=${wait ? 'y' : 'n'},address=localhost:${portOf(port) ?? DEFAULT_PORT}`

/**
 * What `java` needs to connect to the debugger of a run, which listens on this computer: the JVM waits at startup until
 * the breakpoints are set. Every JVM a task starts connects on its own, tests in several modules too.
 */
export const listenArgument = (port: number): string => `-agentlib:jdwp=transport=dt_socket,server=n,suspend=y,address=localhost:${port}`

/** A run started in debug, while the debugger listens for its JVMs. `apps`: how many of them are connected now. */
export type DebugListener = { run: string; name: string; port: number; apps: number }

/** A connection as it is saved. Throws what is wrong with it. */
export const cleanConnection = ({ name, port }: { name: string; port: string | number }): Omit<Connection, 'id'> => {
  const number = portOf(port)
  if (number === null) throw new Error('The port is a number from 1 to 65535, such as 5005.')
  return { name: name.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME) || `Port ${number}`, port: number }
}

/** A BigDecimal: its digits, and how many of them are after the point. */
export const decimalText = (unscaled: bigint, scale: number): string => {
  if (scale <= 0) return scale === 0 ? String(unscaled) : `${unscaled}E+${-scale}`
  const digits = String(unscaled < 0n ? -unscaled : unscaled).padStart(scale + 1, '0')
  return `${unscaled < 0n ? '-' : ''}${digits.slice(0, -scale)}.${digits.slice(-scale)}`
}
