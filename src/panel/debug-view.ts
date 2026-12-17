// The Debug tab: the app it is connected to, what is paused there, and the breakpoints. State in, HTML string out.
import { breakpointText, frameText, type Connection, type DebugState, type ShownBreakpoint, type ShownFrame, type ShownStop, type ShownThread, type Variable } from '../core/debug'
import { askButton, esc, iconButton } from './html'
import { ICONS, type IconName } from './icons'
import type { PanelState } from './store'

/** What the person opened among the variables: what each holds, by its path, such as "order/items/[0]". */
export type OpenVariables = Record<string, Variable[] | 'loading'>

const title = (text: string, extra = ''): string => `<div class="c-debug_head"><span class="c-debug_title">${text}</span>${extra}</div>`

const connectionRow = (one: Connection, { session }: DebugState, asking: string | null): string => {
  const mine = session?.connection.id === one.id ? session : null
  const data = `data-id="${esc(one.id)}"`
  const status = mine ? (mine.state === 'connecting' ? 'connecting…' : `connected · Java ${mine.java}`) : `localhost:${one.port}`
  const button = mine
    ? `<button class="c-btn" data-action="debug-disconnect" title="The app goes on without the debugger">Disconnect</button>`
    : session
      ? ''
      : `<button class="c-btn is-primary" data-action="debug-connect" ${data}>Connect</button>`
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
  const { stops, current, worktree } = debug
  if (!stops.length) return ''
  const stop = stops.find(({ thread }) => thread === current?.thread)
  const others = stops.filter((one) => one !== stop)
  const otherRow = (one: ShownStop): string =>
    `<button class="c-debug_frame" data-action="debug-frame" data-thread="${esc(one.thread)}" data-frame="0" title="${esc(one.threadName)}">⏸ ${esc(one.place)} <span class="c-row_desc">${esc(one.threadName)}</span></button>`
  const waiting = others.length
    ? title(stop ? 'Also paused' : 'Paused', `<button class="c-link_btn" data-action="debug-resume-all">Resume all</button>`) + others.map(otherRow).join('')
    : ''
  if (!stop || !current) return `<section class="c-debug_paused">${waiting}</section>`
  const data = `data-thread="${esc(stop.thread)}"`
  return `
    <section class="c-debug_paused">
      <div class="c-debug_where"><span class="c-debug_place" title="${esc(stop.threadName)}">⏸ ${esc(stop.place)}</span><span class="c-row_meta" data-since="${stop.since}"></span></div>
      <div class="c-debug_tools">
        ${toolButton('resume', 'debug-resume', 'Resume', data)}
        ${toolButton('stepOver', 'debug-step', 'Step over: run this line', `${data} data-kind="over"`)}
        ${toolButton('stepInto', 'debug-step', 'Step into: go inside the call of this line', `${data} data-kind="into"`)}
        ${toolButton('stepOut', 'debug-step', 'Step out: run to the end of this method', `${data} data-kind="out"`)}
        ${stop.breakpoints.length ? `<button class="c-btn" data-action="debug-skip" ${data} title="Turns this breakpoint off, and lets go every thread it paused">Turn off and resume</button>` : ''}
      </div>
      ${current.otherCode ? `<div class="c-notice">The app runs other code than this file in <b>${esc(worktree ?? '')}</b>: lines and variables do not match. Connect from the worktree it was deployed from, or deploy this one.</div>` : ''}
      ${codeHtml(current)}
      ${title('Variables')}
      ${current.variables.length ? variableRows(current.variables, opened, '', 0) : '<div class="c-debug_none">None here. Code compiled without debug information has no names to show.</div>'}
      ${stackHtml(current, allFrames)}
      ${waiting}
    </section>`
}

/** What to do first, for an app that is not started in debug. */
const HELP = `
  <div class="c-debug_none">Start your app with a debug port, then connect to it here:
    <ul><li>Gradle: add <code>--debug-jvm</code> to <code>bootRun</code>, <code>run</code> or <code>test</code> (port 5005)</li>
    <li>Tomcat: <code>catalina jpda start</code> (port 8000)</li>
    <li>Java: <code>-agentlib:jdwp=transport=dt_socket,server=y,suspend=n,address=localhost:5005</code></li></ul></div>`

export const debugView = ({ debug, asking, connectionAt, opened, allFrames }: Pick<PanelState, 'debug' | 'asking' | 'connectionAt' | 'opened' | 'allFrames'>): string => {
  if (!debug) return ''
  const { connections, breakpoints, session, message, worktree } = debug
  if (!worktree) return ''
  const hit = new Set(debug.stops.flatMap((stop) => stop.breakpoints))
  const add = session || connectionAt !== null ? '' : `<button class="c-new_btn" data-action="debug-connection-new" title="Save an app that listens for a debugger"><span class="c-new_icon">${ICONS.plus}</span>New connection</button>`
  return `
    <div class="c-debug">
      ${message ? `<div class="c-notice">${esc(message)}</div>` : ''}
      ${title(session ? `Connected from ${esc(session.worktree)}` : 'Connections', add)}
      ${connections.filter((one) => !session || session.connection.id === one.id).map((one) => connectionRow(one, debug, asking) + (connectionAt === one.id ? '<div data-connection></div>' : '')).join('')}
      ${connectionAt === '' ? '<div data-connection></div>' : ''}
      ${connections.length === 0 && connectionAt === null ? HELP : ''}
      ${pausedHtml(debug, opened, allFrames)}
      ${title('Breakpoints')}
      <div data-breakpoint></div>
      ${breakpoints.map((one) => breakpointRow(one, hit.has(one.id))).join('')}
    </div>`
}
