// The Debug view of a file: its code, read only, with the breakpoints in the margin and the line where the app is paused.
// Orca shows it in an editor tab, next to its own editor.
import type { CodeState } from '../core/debug'
import { moveOf } from '../core/debug-keys'
import { languageOf } from '../core/languages'
import { sourceId } from '../core/source-id'
import { codeHtml, editHtml, elsewhereHtml, lineMarks, menuOf, type LineMark } from './view'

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
  if (event.key === 'Escape') return closeMenu()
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
