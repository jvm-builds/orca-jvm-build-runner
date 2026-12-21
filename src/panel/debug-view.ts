// The Debug tab: the app it is connected to, what is paused there, and the breakpoints. State in, HTML string out.
import { breakpointText, frameText, type Connection, type DebugListener, type DebugState, type ShownBreakpoint, type ShownFrame, type ShownStop, type ShownThread, type Variable } from '../core/debug'
import { KEY_NAMES } from '../core/debug-keys'
import { askButton, esc, iconButton } from './html'
import { ICONS, type IconName } from './icons'
import type { PanelState } from './store'

/** What the person opened among the variables: what each holds, by its path, such as "order/items/[0]". */
export type OpenVariables = Record<string, Variable[] | 'loading'>

/** What waits for a second click when all breakpoints are to go. */
export const ALL_BREAKPOINTS = 'all breakpoints'

const title = (text: string, extra = ''): string => `<div class="c-debug_head"><span class="c-debug_title">${text}</span>${extra}</div>`

const connectionRow = (one: Connection, { sessions }: DebugState, asking: string | null): string => {
  const mine = sessions.find(({ connection }) => connection.id === one.id)
  const data = `data-id="${esc(one.id)}"`
  const status = mine ? (mine.state === 'connecting' ? 'connecting…' : `connected · Java ${mine.java}`) + (mine.from ? ` · from ${mine.from}` : '') : `localhost:${one.port}`
  const button = mine
    ? iconButton('stop', 'debug-disconnect', `Disconnect from ${one.name}: the app goes on without the debugger`, data)
    : iconButton('bug', 'debug-connect', `Connect to ${one.name}`, data, 'is-connect')
  const change = mine
    ? ''
    : iconButton('edit', 'debug-connection-edit', `Edit ${one.name}`, data) +
      askButton('trash', 'debug-connection-remove', `Delete ${one.name}`, data, asking === one.id, 'Delete?')
  return `
    <div class="c-debug_row${mine ? ' is-on' : ''}${asking === one.id ? ' is-asking' : ''}">
      <span class="c-debug_dot${mine ? ' is-connected' : ''}"></span>
      <span class="c-row_name" title="${esc(`${one.name} (localhost:${one.port})`)}">${esc(one.name)}</span>
      <span class="c-row_desc">${esc(status)}</span>
      <span class="c-debug_more">${change}</span>${button}
    </div>`
}

/** A task started in debug, until its first JVM connects: then that one has a row of its own. */
const listenerRow = ({ name, port }: DebugListener): string => `
    <div class="c-debug_row">
      <span class="c-debug_dot is-waiting"></span>
      <span class="c-row_name" title="${esc(`${name}\nStarted in debug: each JVM it starts connects to the debugger on localhost:${port}, and waits until the breakpoints are set.`)}">${esc(name)}</span>
      <span class="c-row_desc">waiting for its JVM · port ${port}</span>
    </div>`

const STATES = {
  set: '',
  waiting: 'class not loaded yet',
  'no-code': 'no code on this line'
} as const

const breakpointRow = (one: ShownBreakpoint, hit: boolean): string => {
  const data = `data-id="${esc(one.id)}"`
  const text = breakpointText(one)
  const state = one.on ? (one.state ? STATES[one.state] : '') : 'off'
  const folder = one.type.slice(0, Math.max(0, one.type.lastIndexOf('.')))
  return `
    <div class="c-debug_row${one.on ? '' : ' is-off'}${hit ? ' is-hit' : ''}">
      <button class="c-debug_mark is-${one.on ? (one.state ?? 'idle') : 'off'}" role="switch" aria-checked="${one.on}" data-action="debug-breakpoint-toggle" ${data} data-on="${one.on}" title="${one.on ? 'Turn off' : 'Turn on'}" aria-label="${esc(`${one.on ? 'Turn off' : 'Turn on'} ${text}`)}"></button>
      <button class="c-debug_link" data-action="debug-breakpoint-open" ${data} title="${esc(`${one.path}:${one.line}\nClick to open it`)}">${esc(text)}</button>
      <span class="c-row_desc${one.state === 'no-code' ? ' is-warning' : ''}">${esc(state || folder)}</span>
      <button class="c-debug_pause" data-action="debug-breakpoint-pause" ${data} data-pause="${one.pause}" title="${
        one.pause === 'thread' ? 'Pauses only the thread that gets here: the rest of the app goes on. Click to pause the whole app.' : 'Pauses the whole app. Click to pause only the thread that gets here.'
      }">${one.pause === 'thread' ? 'thread' : 'whole app'}</button>
      ${iconButton('close', 'debug-breakpoint-remove', `Remove ${text}`, data)}
    </div>`
}

const toolButton = (icon: IconName, action: string, label: string, data: string): string =>
  `<button class="c-debug_tool" data-action="${action}" ${data} title="${esc(label)}" aria-label="${esc(label)}">${ICONS[icon]}</button>`

/** Names and values, and under those that are open, what they hold. */
const variableRows = (list: readonly Variable[], opened: OpenVariables, parent: string, depth: number): string =>
  list
    .map((one, at) => {
      // Two fields can have one name, when a class hides that of its parent.
      const path = `${parent}/${at}:${one.name}`
      const inside = opened[path]
      const data = one.object ? ` data-action="debug-variable" data-path="${esc(path)}" data-object="${esc(one.object.id)}" data-tag="${esc(one.object.tag)}" role="button" tabindex="0" aria-expanded="${inside !== undefined}"` : ''
      const row = `
        <div class="c-debug_variable${inside ? ' is-open' : ''}" style="--depth: ${depth}"${data} title="${esc([one.name, one.type, one.text].filter(Boolean).join('\n'))}">
          <span class="c-group_chev">${one.object ? ICONS.chevron : ''}</span><span class="c-debug_name">${esc(one.name)}</span><span class="c-debug_value${one.text === 'null' ? ' is-null' : ''}">${esc(one.text)}</span>
        </div>`
      if (!inside) return row
      if (inside === 'loading') return row
      return row + (inside.length ? variableRows(inside, opened, path, depth + 1) : `<div class="c-debug_variable is-none" style="--depth: ${depth + 1}">empty</div>`)
    })
    .join('')

const codeHtml = ({ code, frames, frame }: ShownThread): string => {
  const line = frames[frame]?.line
  if (!code) return ''
  // A narrow sidebar has no room for the indentation they share.
  const lines = code.text.map((one) => one.replace(/\t/g, '    '))
  const indent = Math.min(...lines.filter((one) => one.trim()).map((one) => one.search(/\S/)))
  return `<pre class="c-debug_code">${lines
    .map((text, at) => {
      const number = code.line + at
      return `<span class="c-debug_line${number === line ? ' is-here' : ''}"><span class="c-debug_number">${number}</span>${esc(text.slice(indent)) || ' '}</span>`
    })
    .join('')}</pre>`
}

/** Lines of the stack that are not in the project are folded, except the chosen one. */
const stackHtml = ({ frames, frame, thread }: ShownThread, all: boolean): string => {
  const row = (one: ShownFrame, at: number): string => `
    <button class="c-debug_frame${at === frame ? ' is-active' : ''}${one.path ? '' : ' is-library'}" data-action="debug-frame" data-thread="${esc(thread)}" data-frame="${at}" title="${esc(`${one.type}.${one.method}${one.path ? `\n${one.path}` : '\nNot in this project'}`)}">${esc(frameText(one))}</button>`
  const shown = frames.map((one, at) => ({ one, at })).filter(({ one, at }) => all || one.path || at === frame || at === 0)
  const hidden = frames.length - shown.length
  const more = all || hidden ? `<button class="c-link_btn" data-action="debug-stack">${all ? 'Only this project' : `Show ${hidden} more`}</button>` : ''
  return title('Stack', more) + shown.map(({ one, at }) => row(one, at)).join('')
}

const pausedHtml = (debug: DebugState, opened: OpenVariables, allFrames: boolean): string => {
  const { stops, current, sessions } = debug
  if (!stops.length) return ''
  const stop = stops.find(({ thread }) => thread === current?.thread)
  const others = stops.filter((one) => one !== stop)
  // With one app, its name says nothing new.
  const appOf = (one: ShownStop): string => (sessions.length > 1 ? `${one.app} · ` : '')
  const otherRow = (one: ShownStop): string =>
    `<button class="c-debug_frame" data-action="debug-frame" data-thread="${esc(one.thread)}" data-frame="0" title="${esc(one.threadName)}">⏸ ${esc(one.place)} <span class="c-row_desc">${esc(appOf(one) + one.threadName)}</span></button>`
  const waiting = others.length
    ? title(stop ? 'Also paused' : 'Paused', `<button class="c-link_btn" data-action="debug-resume-all">Resume all</button>`) + others.map(otherRow).join('')
    : ''
  if (!stop || !current) return `<section class="c-debug_paused">${waiting}</section>`
  const data = `data-thread="${esc(stop.thread)}"`
  return `
    <section class="c-debug_paused">
      <div class="c-debug_where"><span class="c-debug_place" title="${esc(stop.threadName)}">⏸ ${esc(appOf(stop) + stop.place)}</span><span class="c-row_meta" data-since="${stop.since}"></span></div>
      <div class="c-debug_tools">
        ${toolButton('resume', 'debug-resume', `Resume (${KEY_NAMES.resume})`, data)}
        ${toolButton('stepOver', 'debug-step', `Step over: run this line (${KEY_NAMES.over})`, `${data} data-kind="over"`)}
        ${toolButton('stepInto', 'debug-step', `Step into: go inside the call of this line (${KEY_NAMES.into})`, `${data} data-kind="into"`)}
        ${toolButton('stepOut', 'debug-step', `Step out: run to the end of this method (${KEY_NAMES.out})`, `${data} data-kind="out"`)}
        ${stop.breakpoints.length ? `<button class="c-btn" data-action="debug-skip" ${data} title="Turns this breakpoint off, and lets go every thread it paused">Turn off and resume</button>` : ''}
      </div>
      ${current.otherCode ? `<div class="c-notice">The app runs other code than this file in <b>${esc(current.worktree)}</b>: lines and variables do not match. Connect from the worktree it was deployed from, or deploy this one.</div>` : ''}
      ${codeHtml(current)}
      ${title('Variables')}
      ${current.variables.length ? variableRows(current.variables, opened, '', 0) : '<div class="c-debug_none">None here. Code compiled without debug information has no names to show.</div>'}
      ${stackHtml(current, allFrames)}
      ${waiting}
    </section>`
}

const breakpointTools = ({ breakpoints, muted }: DebugState, asking: string | null): string => {
  if (!breakpoints.length && !muted) return ''
  const label = muted ? 'Unmute: breakpoints that are on stop the app again' : 'Mute all breakpoints: nothing stops until you unmute them'
  const mute = `<button class="c-row_btn c-debug_mute${muted ? ' is-active' : ''}" data-action="debug-mute" data-on="${muted}" aria-pressed="${muted}" title="${label}" aria-label="${label}">${ICONS.mute}</button>`
  const remove = breakpoints.length ? askButton('trash', 'debug-breakpoints-remove', 'Remove all breakpoints of this worktree', '', asking === ALL_BREAKPOINTS, 'Remove all?') : ''
  return `<span class="c-debug_all">${mute}${remove}</span>`
}

/** Where else breakpoints are set: nothing in Orca's editor says so. */
const WAYS = `
  <div class="c-debug_none">No breakpoints yet. Type a class to open it, then click next to a line number. Or add the line yourself, such as <code>UserService:42</code>.</div>`

const elsewhereHtml = ({ elsewhere, worktree }: DebugState): string => {
  if (!elsewhere || !worktree) return ''
  const { from, breakpoints: count } = elsewhere
  return `<div class="c-notice">You are in <b>${esc(worktree)}</b>, but the debugger is connected from <b>${esc(from)}</b>: ${
    count === 1 ? 'the breakpoint here does' : `the ${count} breakpoints here do`
  } not stop the app.<button class="c-btn c-debug_use" data-action="debug-worktree" title="The debugger stays connected, with the breakpoints and files of this worktree">Use ${esc(worktree)} instead</button></div>`
}

/** What to do first, for an app that is not started in debug. */
const HELP = `
  <div class="c-debug_none">Click the bug of a Gradle or Maven task, next to ▶: it starts in debug, and connects here.
    Or start your app with a debug port, then connect to it here:
    <ul><li>Gradle: add <code>--debug-jvm</code> to <code>bootRun</code>, <code>run</code> or <code>test</code> (port 5005)</li>
    <li>Tomcat: <code>catalina jpda start</code> (port 8000)</li>
    <li>Any other: <b>New connection</b> gives you the option to add</li></ul></div>`

export const debugView = ({ debug, asking, connectionAt, opened, allFrames }: Pick<PanelState, 'debug' | 'asking' | 'connectionAt' | 'opened' | 'allFrames'>): string => {
  if (!debug) return ''
  const { connections, breakpoints, muted, sessions, message, worktree, listening } = debug
  if (!worktree) return ''
  const hit = new Set(debug.stops.flatMap((stop) => stop.breakpoints))
  // An app connected from another project is not in the list of this one: its button to disconnect is needed all the same.
  const waiting = listening.filter(({ apps }) => apps === 0)
  const listed = [...sessions.map(({ connection }) => connection).filter(({ id }) => !connections.some((one) => one.id === id)), ...connections]
  const add = connectionAt !== null ? '' : `<button class="c-new_btn" data-action="debug-connection-new" title="Save an app that listens for a debugger"><span class="c-new_icon">${ICONS.plus}</span>New connection</button>`
  return `
    <div class="c-debug">
      ${message ? `<div class="c-notice">${esc(message)}</div>` : ''}
      ${elsewhereHtml(debug)}
      ${title('Connections', add)}
      ${waiting.map(listenerRow).join('')}
      ${listed.map((one) => connectionRow(one, debug, asking) + (connectionAt === one.id ? '<div data-connection></div>' : '')).join('')}
      ${connectionAt === '' ? '<div data-connection></div>' : ''}
      ${listed.length + waiting.length === 0 && connectionAt === null ? HELP : ''}
      ${pausedHtml(debug, opened, allFrames)}
      ${title(muted ? 'Breakpoints · muted' : 'Breakpoints', breakpointTools(debug, asking))}
      <div data-breakpoint></div>
      <div class="${muted ? 'is-muted' : ''}">${breakpoints.map((one) => breakpointRow(one, hit.has(one.id))).join('')}</div>
      ${breakpoints.length ? '' : WAYS}
    </div>`
}
