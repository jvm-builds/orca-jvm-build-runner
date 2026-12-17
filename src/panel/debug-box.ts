// The two forms of the Debug tab: a new breakpoint, and a connection. Like the command editor, their elements are kept and
// moved back in after each paint of the list, so that a stop does not lose what is being typed.
import { debugArgument } from '../core/debug'
import { completeName, isComplete } from '../core/java-files'
import { bareName as nameOf } from '../core/languages'
import { esc } from './html'

/** Keeps an element, with its focus and cursor, across paints. */
const keep = (element: HTMLElement) => {
  let focused: HTMLInputElement | null = null
  let selection: [number, number] = [0, 0]
  return {
    /** Before a paint. */
    save: (): void => {
      const active = document.activeElement
      focused = active instanceof HTMLInputElement && element.contains(active) ? active : null
      if (focused) selection = [focused.selectionStart ?? 0, focused.selectionEnd ?? 0]
    },
    /** After it. */
    restore: (slot: Element | null): void => {
      if (!slot) return
      slot.append(element)
      focused?.focus({ preventScroll: true })
      if (focused?.type === 'text') focused.setSelectionRange(...selection)
    }
  }
}

type BreakpointOptions = {
  offer: (text: string) => Promise<string[]>
  /** Adds it; answers with why it could not, or null. */
  add: (text: string) => Promise<string | null>
  /** Shows the file of a class that has no line yet; answers the same. */
  open: (text: string) => Promise<string | null>
}

export const createBreakpointBox = ({ offer, add, open }: BreakpointOptions) => {
  const element = document.createElement('div')
  element.className = 'c-debug_add'
  element.innerHTML = `
    <input class="c-editor_input is-code" type="text" maxlength="500" autocomplete="off" spellcheck="false" placeholder="UserService:42" aria-label="New breakpoint: a class and a line. A class alone opens its file" />
    <div class="c-debug_offer" role="listbox"></div>
    <div class="c-editor_note is-danger" role="alert" hidden></div>
    <div class="c-editor_note" role="status" hidden>Opening…</div>`
  const [input, list, error, opening] = element.children as unknown as [HTMLInputElement, HTMLElement, HTMLElement, HTMLElement]
  let paths: string[] = []
  let active = 0
  let asked = 0
  /** The offers for what is typed, on their way. */
  let latest: Promise<void> = Promise.resolve()

  const paintList = (): void => {
    list.innerHTML = paths
      .map(
        (path, at) =>
          `<div class="c-editor_item${at === active ? ' is-active' : ''}" role="option" aria-selected="${at === active}" data-offer="${at}" title="${esc(path)}"><span class="c-editor_path">${esc(nameOf(path))}</span><span class="c-editor_group">${esc(path.slice(0, path.lastIndexOf('/')))}</span></div>`
      )
      .join('')
  }
  const hide = (): void => {
    asked++
    paths = []
    paintList()
  }
  const showError = (text: string | null): void => {
    error.hidden = !text
    error.textContent = text
  }

  const pick = (at: number): void => {
    const path = paths[at]
    if (!path) return
    const line = /:\d*$/.exec(input.value)?.[0] ?? ':'
    input.value = completeName(paths, path, input.value) + line
    hide()
    input.focus()
  }

  const isChosen = (): boolean => {
    const path = paths[active]
    return !path || isComplete(input.value, completeName(paths, path, input.value))
  }

  /** The name stays, for the line that the person finds in the file. */
  const show = async (): Promise<void> => {
    hide()
    showError(null)
    const text = input.value.trim().replace(/:?$/, ':')
    if (text === ':') return
    input.value = text
    opening.hidden = false
    const problem = await open(text)
    opening.hidden = true
    if (input.value === text) showError(problem)
  }

  const submit = async (): Promise<void> => {
    if (!/:\d+$/.test(input.value.trim())) return show()
    hide()
    const text = input.value
    const problem = await add(text)
    showError(problem)
    if (!problem && input.value === text) input.value = ''
  }

  const find = async (): Promise<void> => {
    showError(null)
    const mine = ++asked
    // Once a line is being typed, the class is chosen.
    const found = /:\d+$/.test(input.value) || !input.value.trim() ? [] : await offer(input.value).catch(() => [])
    if (mine !== asked) return
    paths = found
    active = 0
    paintList()
  }
  input.addEventListener('input', () => void (latest = find()))
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      // Someone who types fast is ahead of the offers.
      void latest.then(() => (isChosen() ? submit() : pick(active)))
    } else if (event.key === 'Tab' && paths.length) {
      event.preventDefault()
      pick(active)
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && paths.length) {
      event.preventDefault()
      active = (active + (event.key === 'ArrowDown' ? 1 : paths.length - 1)) % paths.length
      paintList()
    } else if (event.key === 'Escape') {
      hide()
      showError(null)
    }
  })
  // Before the field loses its focus.
  list.addEventListener('mousedown', (event) => {
    event.preventDefault()
    const item = (event.target as Element).closest<HTMLElement>('[data-offer]')
    if (item) pick(Number(item.dataset.offer))
  })
  // A paint takes the focus away too, and gives it back at once.
  input.addEventListener('blur', () => setTimeout(() => document.activeElement !== input && hide()))

  return { element, ...keep(element) }
}

type ConnectionOptions = {
  save: (connection: { id?: string; name: string; port: string }) => Promise<string | null>
  close: () => void
}

export const createConnectionBox = ({ save, close }: ConnectionOptions) => {
  const element = document.createElement('div')
  element.className = 'c-editor'
  element.innerHTML = `
    <label class="c-editor_field"><span class="c-editor_label">Name</span>
      <input class="c-editor_input" name="name" type="text" maxlength="80" autocomplete="off" spellcheck="false" placeholder="e.g. Tomcat" /></label>
    <label class="c-editor_field"><span class="c-editor_label">Port, on this computer</span>
      <input class="c-editor_input is-code" name="port" type="text" inputmode="numeric" maxlength="20" autocomplete="off" spellcheck="false" placeholder="5005" /></label>
    <div class="c-editor_label">Start your app with this option of <code>java</code></div>
    <div class="c-debug_start"><code></code><button class="c-btn" data-copy>Copy</button></div>
    <label class="c-editor_check" title="For code that runs while the app starts. Nothing runs until you connect."><input type="checkbox" name="wait" /> Wait for the debugger at startup</label>
    <div class="c-editor_note is-danger" role="alert" hidden></div>
    <div class="c-editor_actions">
      <button class="c-btn is-primary" data-action="debug-connection-save" title="Enter">Save</button>
      <button class="c-btn is-plain" data-action="debug-connection-close">Cancel</button>
    </div>`
  const name = element.querySelector('[name="name"]') as HTMLInputElement
  const port = element.querySelector('[name="port"]') as HTMLInputElement
  const wait = element.querySelector('[name="wait"]') as HTMLInputElement
  const line = element.querySelector('.c-debug_start code') as HTMLElement
  const copy = element.querySelector('[data-copy]') as HTMLButtonElement
  const error = element.querySelector('[role="alert"]') as HTMLElement
  let id: string | undefined

  const paintLine = (): void => {
    line.textContent = debugArgument(port.value, wait.checked)
    copy.textContent = 'Copy'
  }
  element.addEventListener('input', paintLine)
  copy.addEventListener('click', async () => {
    // The line stays selected: where Orca lets no panel copy, the person still can.
    getSelection()?.selectAllChildren(line)
    const copied = document.execCommand('copy') || (await navigator.clipboard.writeText(line.textContent ?? '').then(() => true, () => false))
    copy.textContent = copied ? 'Copied' : 'Press Ctrl+C'
  })

  const showError = (text: string | null): void => {
    error.hidden = !text
    error.textContent = text
  }
  const submit = async (): Promise<void> => showError(await save({ ...(id ? { id } : {}), name: name.value, port: port.value }))

  element.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close()
    else if (event.key === 'Enter' && !event.isComposing && event.target instanceof HTMLInputElement) {
      event.preventDefault()
      void submit()
    }
  })

  return {
    element,
    ...keep(element),
    /** Fills the form with a connection, or empties it for a new one. */
    open: (one?: { id: string; name: string; port: number }): void => {
      id = one?.id
      name.value = one?.name ?? ''
      port.value = one ? String(one.port) : ''
      wait.checked = false
      paintLine()
      showError(null)
    },
    start: (): void => name.focus(),
    submit
  }
}
