// The Debug view: the code of a file as HTML, and the marks of each line. Pure, as src/panel/view.ts is.
import type { CodeState, ShownBreakpoint } from '../core/debug'
import { tokenLines } from '../core/highlight'
import type { Language } from '../core/languages'
import { esc } from '../panel/html'

/** Lines laid out together: see .c-chunk. */
const CHUNK = 100

export const codeHtml = (text: string, language: Language): { html: string; lines: number } => {
  const lines = tokenLines(text, language).map(
    (tokens, at) =>
      `<div class="c-line" data-line="${at + 1}"><span class="c-gutter"><span class="c-dot"></span>${at + 1}</span><span class="c-line_text">${
        tokens.map((one) => (one.kind ? `<span class="is-${one.kind}">${esc(one.text)}</span>` : esc(one.text))).join('')
      }\n</span></div>`
  )
  const chunks: string[] = []
  for (let at = 0; at < lines.length; at += CHUNK) {
    const some = lines.slice(at, at + CHUNK)
    chunks.push(`<div class="c-chunk" style="--lines: ${some.length}">${some.join('')}</div>`)
  }
  return { html: chunks.join(''), lines: lines.length }
}

const STATES = { set: 'can stop here', waiting: 'the app has not loaded this class yet', 'no-code': 'no code runs on this line' } as const

const breakpointTitle = (one: ShownBreakpoint, { muted, connectedFrom }: CodeState): string =>
  [
    `Breakpoint${one.on ? '' : ', off'}${one.on && one.state ? `: ${STATES[one.state]}` : ''}`,
    one.pause === 'thread' ? 'Pauses the thread that gets here' : 'Pauses the whole app',
    ...(muted ? ['All breakpoints are muted'] : []),
    ...(connectedFrom ? [`Does not stop: the debugger is connected from ${connectedFrom}`] : []),
    'Click to remove it, right-click for more'
  ].join('\n')

/** What is special about a line: its classes, and what its margin says when pointed at. */
export type LineMark = { classes: string[]; title: string }

export const lineMarks = (state: CodeState): Map<number, LineMark> => {
  const { breakpoints, connectedFrom, here, top } = state
  const marks = new Map<number, LineMark>()
  for (const one of breakpoints) marks.set(one.line, { classes: one.on ? ['is-on', connectedFrom ? 'is-waiting' : `is-${one.state ?? 'idle'}`] : ['is-off'], title: breakpointTitle(one, state) })
  if (here !== null) {
    const mark = marks.get(here)
    marks.set(here, { classes: [...(mark?.classes ?? []), 'is-here', ...(top ? [] : ['is-caller'])], title: mark?.title ?? '' })
  }
  return marks
}

/** Orca's button for its own editor has no text, only this icon: lucide's code. */
const SOURCE_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-label="Source"><path d="M16 18l6-6-6-6M8 6l-6 6 6 6"/></svg>'

export const editHtml = (line: number): string => `Now click ${SOURCE_ICON} above, next to the pen, to edit at line ${line} <span aria-hidden="true">↑</span>`

export const elsewhereHtml = (connectedFrom: string): string =>
  `The debugger is connected from <b>${esc(connectedFrom)}</b>: breakpoints here do not stop the app. <button class="c-bar_btn" data-use>Use this worktree instead</button>`

export type MenuItem = { action: 'toggle' | 'pause' | 'remove'; label: string }

export const menuOf = (one: ShownBreakpoint): MenuItem[] => [
  { action: 'toggle', label: one.on ? 'Turn off' : 'Turn on' },
  { action: 'pause', label: one.pause === 'thread' ? 'Pause the whole app' : 'Pause only the thread' },
  { action: 'remove', label: 'Remove' }
]
