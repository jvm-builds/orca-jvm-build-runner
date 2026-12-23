// The Debug view of a file: its code, read only, with the breakpoints in the margin and the line where the app is paused.
// Orca shows it in an editor tab, next to its own editor.
import type { CodeState, Variable } from '../core/debug'
import { moveOf } from '../core/debug-keys'
import { chainAt, wordAt } from '../core/hover'
import { languageOf } from '../core/languages'
import { sourceId } from '../core/source-id'
import { codeHtml, editHtml, elsewhereHtml, hoverHtml, lineMarks, menuOf, type LineMark, type OpenInHover } from './view'

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const about = byId('about')
const edit = byId<HTMLButtonElement>('edit')
const notice = byId('notice')
const code = byId('code')
const menu = byId('menu')

const JAVA = languageOf('X.java')!
const request = orca.plugin.request.bind(orca.plugin)

let text: string | null = null
let count = 0
/** Null while the file is looked for, and when it is not in the worktree. */
let state: CodeState | null = null
let marks = new Map<number, LineMark>()
/** The last place this view was sent to. */
let revealed = 0
/** Answers of earlier questions come too late. */
let asked = 0
/** What went wrong with the last click. It stays until the next one. */
let problem = ''
/** "Edit" was clicked: the line that Orca's editor will open at. */
let editAt: number | null = null

const lineAt = (number: number): HTMLElement | null => code.querySelector(`[data-line="${number}"]`)

const paintNotice = (): void => {
  const words = problem || (state?.otherCode ? 'The app runs other code than this file: lines and variables do not match. Connect from the worktree it was deployed from, or deploy this one.' : '')
  const html = words ? '' : editAt !== null ? editHtml(editAt) : state?.connectedFrom ? elsewhereHtml(state.connectedFrom) : ''
  notice.hidden = !words && !html
  notice.classList.toggle('is-edit', !words && editAt !== null)
  if (html) notice.innerHTML = html
  else notice.textContent = words
}

const paintMarks = (): void => {
  for (const [number, { classes }] of marks) {
    const line = lineAt(number)
    line?.classList.remove(...classes)
    line?.querySelector('.c-gutter')?.removeAttribute('title')
  }
  marks = state ? lineMarks(state) : new Map()
  for (const [number, { classes, title }] of marks) {
    const line = lineAt(number)
    line?.classList.add(...classes)
    if (title) line?.querySelector('.c-gutter')?.setAttribute('title', title)
  }
  code.classList.toggle('is-live', state !== null)
  code.classList.toggle('is-muted', state?.muted ?? false)
}

/** Scrolls only when the line is not well on screen: steps then move the mark, not the code. */
const goTo = (number: number, flash: boolean): void => {
  const line = lineAt(number)
  if (!line) return
  const box = line.getBoundingClientRect()
  const view = code.getBoundingClientRect()
  const margin = Math.min(box.height * 3, view.height / 4)
  if (box.top < view.top + margin || box.bottom > view.bottom - margin) line.scrollIntoView({ block: 'center', inline: 'start' })
  if (!flash) return
  line.classList.remove('is-shown')
  void line.offsetWidth
  line.classList.add('is-shown')
}

const show = (next: CodeState | null): void => {
  // A step or a resume: what the popup said may be wrong now.
  if (next?.thread !== state?.thread || next?.here !== state?.here || !next?.thread) closeHover()
  state = next
  about.textContent = next ? `${next.path} · read only` : 'Not a source file of the worktree you are in: no breakpoints here'
  about.title = about.textContent
  edit.hidden = !next
  paintMarks()
  paintNotice()
  if (next?.reveal && next.reveal.id !== revealed) {
    revealed = next.reveal.id
    goTo(next.reveal.line, next.here !== next.reveal.line)
  }
}

const load = async (task: () => Promise<CodeState | null>): Promise<void> => {
  const mine = ++asked
  const next = await task().catch((error: unknown) => {
    problem = error instanceof Error ? error.message : String(error)
    return state
  })
  if (mine === asked) show(next)
}

const read = (next: string): void => {
  if (next === text) return
  text = next
  const top = code.scrollTop
  const shown = codeHtml(next, JAVA)
  count = shown.lines
  code.style.setProperty('--digits', String(Math.max(3, String(count).length)))
  code.innerHTML = shown.html
  code.scrollTop = top
  marks = new Map()
  const id = sourceId(next)
  void load(() => request('code.open', id))
}

orca.document?.onDidChange(({ content }) => {
  if (content.kind === 'text') read(content.text)
})

/** Asks again what is known of this file; one whose file was not found can be found now. */
const refresh = (): void => {
  if (state) {
    const { root, path } = state
    void load(() => request('code.state', { root, path }))
  } else if (text !== null) {
    const id = sourceId(text)
    void load(() => request('code.open', id))
  }
}
orca.plugin.on('code.changed', refresh)
// The worktree comes to the front: it can be another one.
document.addEventListener('visibilitychange', () => {
  editAt = null
  paintNotice()
  if (document.visibilityState === 'visible') refresh()
})

// --- Breakpoints

notice.addEventListener('click', (event) => {
  if (event.target instanceof Element && event.target.closest('[data-use]')) act(() => request('debug.worktree'))
})

const numberOf = (target: EventTarget | null): number | null => {
  const gutter = target instanceof Element ? target.closest('.c-gutter') : null
  return gutter ? Number(gutter.parentElement!.dataset.line) : null
}

const closeMenu = (): void => void (menu.hidden = true)

const act = (task: () => Promise<unknown>): void => {
  problem = ''
  editAt = null
  void task().then(refresh, (error: unknown) => {
    problem = error instanceof Error ? error.message : String(error)
    paintNotice()
  })
}

code.addEventListener('click', (event) => {
  const line = numberOf(event.target)
  if (line === null || !state) return
  const { root, path } = state
  act(() => request('code.toggle', { root, path, line }))
})

code.addEventListener('contextmenu', (event) => {
  const line = numberOf(event.target)
  const one = state?.breakpoints.find((each) => each.line === line)
  if (!one) return closeMenu()
  event.preventDefault()
  const actions = {
    toggle: () => request('debug.breakpoint.set', { id: one.id, on: !one.on }),
    pause: () => request('debug.breakpoint.set', { id: one.id, pause: one.pause === 'thread' ? 'all' : 'thread' }),
    remove: () => request('debug.breakpoint.remove', { id: one.id })
  } as const
  menu.replaceChildren(
    ...menuOf(one).map(({ action, label }) => {
      const button = document.createElement('button')
      button.setAttribute('role', 'menuitem')
      button.textContent = label
      button.addEventListener('click', () => {
        closeMenu()
        act(actions[action])
      })
      return button
    })
  )
  menu.hidden = false
  menu.style.left = `${Math.min(event.clientX, window.innerWidth - menu.offsetWidth - 4)}px`
  menu.style.top = `${Math.min(event.clientY, window.innerHeight - menu.offsetHeight - 4)}px`
  ;(menu.firstElementChild as HTMLElement).focus()
})
document.addEventListener('pointerdown', (event) => {
  if (!menu.contains(event.target as Node)) closeMenu()
})
code.addEventListener('scroll', closeMenu, { passive: true })
window.addEventListener('blur', closeMenu)

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    closeHover()
    return closeMenu()
  }
  if (!menu.hidden && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault()
    const items = [...menu.children] as HTMLElement[]
    const at = items.indexOf(document.activeElement as HTMLElement)
    return items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]!.focus()
  }
  const move = moveOf(event)
  if (!move) return
  event.preventDefault()
  // A key held down would step past what the person wants to see.
  if (event.repeat || !state?.thread) return
  const { thread, root, path } = state
  act(() => (move === 'resume' ? request('debug.resume', { thread }) : request('debug.step', { thread, kind: move, seenIn: { root, path } })))
})

// --- What a name holds, while the thread is paused in this file

const hover = byId('hover')
/** How long the pointer rests on a name: the setting "Debugger: Hover delay (ms)". */
let hoverDelay = 400
const readHoverDelay = (): void => {
  orca.settings.get('debugHoverDelay').then(
    (value) => (hoverDelay = typeof value === 'number' && value >= 100 ? Math.min(value, 3000) : 400),
    () => undefined
  )
}
readHoverDelay()
orca.settings.onDidChange(({ key }) => key === 'debugHoverDelay' && readHoverDelay())

/** What the popup shows, and the box of its name: leaving both closes it. */
let shown: { variable: Variable; box: DOMRect; opened: OpenInHover } | null = null
let resting: ReturnType<typeof setTimeout> | undefined
let closing: ReturnType<typeof setTimeout> | undefined
/** Answers of earlier pointings come too late. */
let pointed = 0

const closeHover = (): void => {
  clearTimeout(resting)
  clearTimeout(closing)
  pointed++
  shown = null
  hover.hidden = true
}

const paintHover = (): void => {
  if (!shown) return
  hover.innerHTML = hoverHtml(shown.variable, shown.opened)
}

/** Under the name, or over it when there is no room below. */
const placeHover = (box: DOMRect): void => {
  hover.hidden = false
  const { offsetWidth: width, offsetHeight: height } = hover
  const below = box.bottom + 2 + height <= window.innerHeight
  hover.style.left = `${Math.max(4, Math.min(box.left, window.innerWidth - width - 4))}px`
  hover.style.top = `${below ? box.bottom + 2 : Math.max(4, box.top - height - 2)}px`
}

type Caret = { node: Node; offset: number }
const caretAt = (x: number, y: number): Caret | null => {
  const position = document.caretPositionFromPoint?.(x, y)
  if (position) return { node: position.offsetNode, offset: position.offset }
  const range = document.caretRangeFromPoint?.(x, y)
  return range ? { node: range.startContainer, offset: range.startOffset } : null
}

/** Texts, comments and numbers hold no names. */
const NO_NAMES = ['is-comment', 'is-string', 'is-number', 'is-annotation']

/** The name under the pointer: its line, the chain to read, and its box. Null when it is no name, or the pointer is beside it. */
const nameAt = (x: number, y: number): { line: number; chain: string[]; box: DOMRect } | null => {
  const caret = caretAt(x, y)
  if (!caret || caret.node.nodeType !== Node.TEXT_NODE) return null
  const parent = caret.node.parentElement
  const text = parent?.closest('.c-line_text')
  if (!parent || !text || NO_NAMES.some((name) => parent.classList.contains(name))) return null
  const before = document.createRange()
  before.setStart(text, 0)
  before.setEnd(caret.node, caret.offset)
  const offset = before.toString().length
  const lineText = text.textContent ?? ''
  const word = wordAt(lineText, offset)
  if (!word) return null
  // The word as a range of its own text node, to know whether the pointer is on it.
  const nodeStart = offset - caret.offset
  const length = caret.node.textContent?.length ?? 0
  if (word.start < nodeStart || word.end > nodeStart + length) return null
  const range = document.createRange()
  range.setStart(caret.node, word.start - nodeStart)
  range.setEnd(caret.node, word.end - nodeStart)
  const box = range.getBoundingClientRect()
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null
  const chain = chainAt(lineText, word.start, word.end, JAVA)
  const line = Number(text.parentElement?.dataset.line)
  return chain && Number.isInteger(line) ? { line, chain, box } : null
}

const isIn = (box: DOMRect, x: number, y: number): boolean => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom

const pointAt = async (x: number, y: number): Promise<void> => {
  // Only in the file of the line of the stack shown, while it is paused.
  if (!state?.thread || state.here === null) return
  const found = nameAt(x, y)
  if (!found) return
  const mine = ++pointed
  const { root, path } = state
  const { variable } = await request('code.hover', { root, path, line: found.line, chain: found.chain }).catch(() => ({ variable: null }))
  if (mine !== pointed || !variable) return
  shown = { variable, box: found.box, opened: {} }
  paintHover()
  placeHover(found.box)
}

code.addEventListener('pointermove', (event) => {
  const { clientX: x, clientY: y } = event
  if (shown) {
    if (isIn(shown.box, x, y)) return clearTimeout(closing)
    // A moment to reach the popup.
    clearTimeout(closing)
    closing = setTimeout(closeHover, 300)
    return
  }
  clearTimeout(resting)
  pointed++
  resting = setTimeout(() => void pointAt(x, y), hoverDelay)
})
code.addEventListener('pointerleave', () => {
  clearTimeout(resting)
  if (shown) closing = setTimeout(closeHover, 300)
})
hover.addEventListener('pointerenter', () => clearTimeout(closing))
hover.addEventListener('pointerleave', () => {
  clearTimeout(closing)
  closing = setTimeout(closeHover, 300)
})
code.addEventListener('scroll', closeHover, { passive: true })
window.addEventListener('blur', closeHover)

// An object opens in the popup, as in the Debug tab.
hover.addEventListener('click', (event) => {
  const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-object]') : null
  if (!row || !shown) return
  const { path = '', object = '', tag = '' } = row.dataset
  const now = shown
  if (now.opened[path]) {
    // Closing one closes what is open inside it.
    for (const key of Object.keys(now.opened)) if (key === path || key.startsWith(`${path}/`)) delete now.opened[key]
    return paintHover()
  }
  now.opened[path] = 'loading'
  paintHover()
  void request('debug.children', { id: object, tag }).then(
    ({ variables }) => {
      if (shown !== now) return
      now.opened[path] = variables
      paintHover()
      placeHover(now.box)
    },
    () => {
      if (shown !== now) return
      delete now.opened[path]
      paintHover()
    }
  )
})

// --- Back to Orca's editor

/** The line to edit: where it is paused when that is on screen, else the first one that shows. */
const lineToEdit = (): number => {
  const view = code.getBoundingClientRect()
  const isSeen = (line: HTMLElement): boolean => {
    const box = line.getBoundingClientRect()
    return box.bottom > view.top && box.top < view.bottom
  }
  const here = state?.here ? lineAt(state.here) : null
  if (state?.here && here && isSeen(here)) return state.here
  const height = lineAt(1)?.getBoundingClientRect().height || 1
  return Math.min(count, Math.max(1, Math.floor(code.scrollTop / height) + 1))
}

edit.addEventListener('click', () => {
  if (!state) return
  const { root, path } = state
  const line = lineToEdit()
  problem = ''
  // Orca keeps the view a tab has, and lets no plugin change it: its editor waits at the line, one click away.
  editAt = line
  paintNotice()
  void request('code.edit', { root, path, line }).catch((error: unknown) => {
    problem = error instanceof Error ? error.message : String(error)
    paintNotice()
  })
})

// --- As Orca's editor looks

type Typography = { cssFontFamily: string; fontSize: number; fontWeight: string; lineHeight: number }
const applyTypography = ({ cssFontFamily, fontSize, fontWeight, lineHeight }: Typography): void => {
  const { style } = document.documentElement
  style.setProperty('--code-font', cssFontFamily)
  style.setProperty('--code-size', `${fontSize}px`)
  style.setProperty('--code-weight', fontWeight)
  // Like Monaco: a small number is a factor, and none means about 1.5.
  style.setProperty('--code-line', `${Math.round(lineHeight < 8 ? fontSize * (lineHeight || 1.5) : lineHeight)}px`)
}
void orca.host.call('editor.readTypography').then(applyTypography, () => undefined)
orca.on('editor.typography.changed', applyTypography)
