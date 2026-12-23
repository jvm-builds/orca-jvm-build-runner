// Wires the store to the page: paints on change, routes clicks by data-action, follows Orca events.
import { formatDuration } from '../core/run-status'
import type { StepKind } from '../core/debug'
import { moveOf } from '../core/debug-keys'
import type { RunnerState } from '../core/types'
import { createEditor } from './editor'
import { createEditorBox } from './editor-box'
import { createBreakpointBox, createConnectionBox } from './debug-box'
import { createHooksBox } from './hooks-box'
import { findFocus, focusName } from './focus'
import { ICONS } from './icons'
import { createStore, type PanelState, type ViewTab } from './store'
import { paletteOf } from './palette'
import { groupTools, renderBody, renderTabs } from './view'

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

const wsLabel = byId<HTMLSpanElement>('ws')
const tabs = byId<HTMLElement>('tabs')
const search = byId<HTMLInputElement>('search')
const searchBox = byId<HTMLLabelElement>('search-box')
const list = byId<HTMLElement>('list')

byId('refresh').innerHTML = ICONS.refresh
const groupButtons = [byId<HTMLButtonElement>('groups-open'), byId<HTMLButtonElement>('groups-close')]
groupButtons[0].innerHTML = ICONS.expandAll
groupButtons[1].innerHTML = ICONS.collapseAll
byId('search-icon').innerHTML = ICONS.search

/** What the list shows: while it stays the same, new tasks must not move what the person looks at. */
let painted = ''

const ANCHORS = '.c-group_head, .c-row'
const anchorOf = (el: HTMLElement): string => `${el.className.split(' ')[0]} ${el.dataset.key ?? el.dataset.project ?? el.dataset.group ?? ''}`

/** The first head or row on screen, and how far it is from the top. Null at the top of the list: what comes above shows. */
const topRow = (): { name: string; offset: number } | null => {
  if (list.scrollTop === 0) return null
  const top = list.getBoundingClientRect().top
  for (const el of list.querySelectorAll<HTMLElement>(ANCHORS)) {
    const box = el.getBoundingClientRect()
    if (box.bottom > top) return { name: anchorOf(el), offset: box.top - top }
  }
  return null
}

const putBack = ({ name, offset }: { name: string; offset: number }): void => {
  for (const el of list.querySelectorAll<HTMLElement>(ANCHORS)) {
    if (anchorOf(el) !== name) continue
    list.scrollTop += el.getBoundingClientRect().top - list.getBoundingClientRect().top - offset
    return
  }
}

/** What has the keyboard's focus in a box, and what is around it: see focus.ts. */
const focusedIn = (box: HTMLElement): string[] => {
  const names: string[] = []
  const active = document.activeElement
  if (active === box || !box.contains(active)) return names
  for (let el = active; el && el !== box; el = el.parentElement) if (el instanceof HTMLElement && el.dataset.action) names.push(focusName(el.dataset))
  return names
}

/** Fills a box, unless it shows that already, and gives the focus back to what had it. `refill` puts back what is not in the HTML. */
const shownIn = new Map<HTMLElement, string>()
const fill = (box: HTMLElement, html: string, refill: () => void = () => undefined): void => {
  if (shownIn.get(box) === html) return
  shownIn.set(box, html)
  const names = focusedIn(box)
  box.innerHTML = html
  refill()
  // The editors keep their own.
  if (names.length === 0 || box.contains(document.activeElement)) return
  findFocus(names, [...box.querySelectorAll<HTMLElement>('[data-action]')], (el) => focusName(el.dataset))?.focus({ preventScroll: true })
}

const paint = (state: PanelState): void => {
  wsLabel.textContent = state.scan?.workspace?.name ?? ''
  fill(tabs, renderTabs(state))
  const tools = groupTools(state)
  groupButtons.forEach((button, i) => {
    button.hidden = tools.hidden
    button.disabled = tools.disabled
    button.title = tools.titles[i]
    button.setAttribute('aria-label', tools.titles[i])
  })
  searchBox.hidden = state.tab === 'running' || state.tab === 'debug' || !state.scan || state.scan.notice !== null
  const { focused, selection } = editorBox.focus()
  const hooksFocus = hooksBox.focus()
  breakpointBox.save()
  connectionBox.save()
  const shown = JSON.stringify([state.tab, state.query, state.scan?.workspace?.id])
  const anchor = shown === painted ? topRow() : null
  painted = shown
  fill(list, renderBody(state), () => {
    if (anchor) putBack(anchor)
    editorBox.restore(list.querySelector('[data-editor]'), focused, selection)
    hooksBox.restore(list.querySelector('[data-hooks]'), hooksFocus.focused, hooksFocus.selection)
    breakpointBox.restore(list.querySelector('[data-breakpoint]'))
    connectionBox.restore(list.querySelector('[data-connection]'))
  })
  keepTime()
}

/** Counts the seconds of what runs, in place; stops by itself once nothing on screen does. */
let clock: ReturnType<typeof setInterval> | undefined
const keepTime = (): void => {
  const running = list.querySelectorAll<HTMLElement>('[data-since]')
  running.forEach((el) => (el.textContent = formatDuration(Date.now() - Number(el.dataset.since))))
  if (running.length > 0) clock ??= setInterval(keepTime, 1000)
  else {
    clearInterval(clock)
    clock = undefined
  }
}

const request = orca.plugin.request.bind(orca.plugin)
const editor = createEditor(
  request,
  (state) => {
    editorBox.update(state)
    const at = state?.node ?? null
    if (at !== store.get().editorAt) store.showEditor(at)
  },
  {
    workspaceId: () => store.get().scan?.workspace?.id,
    done: (runner) => {
      store.setRunner(runner)
      void store.refresh()
    }
  }
)
const editorBox = createEditorBox(editor)
const hooksBox = createHooksBox({ save: (key, hooks) => store.saveHooks(key, hooks), close: () => store.showHooks(null) })
const breakpointBox = createBreakpointBox({
  offer: (text) => store.debug.offer(text),
  add: (text) => store.debug.addBreakpoint(text),
  open: (text) => store.debug.openClass(text)
})
const connectionBox = createConnectionBox({ save: (connection) => store.debug.saveConnection(connection), close: () => store.debug.showConnection(null) })

/**
 * Whether the person can see the panel. Orca keeps it running behind another sidebar tab. It says so through the page's
 * visibility, or, where plugin pages are plain frames, only by leaving the page no room.
 */
const isShown = (): boolean => document.visibilityState === 'visible' && window.innerWidth > 0 && window.innerHeight > 0
const store = createStore(request, paint, Date.now, isShown)
const loadOpen = (): void => void store.loadOpen()
document.addEventListener('visibilitychange', loadOpen)

/** Only its return counts: every step of a resize is an event. */
let wasShown = isShown()
window.addEventListener('resize', () => {
  const shown = isShown()
  if (shown && !wasShown) loadOpen()
  wasShown = shown
})

/** Opens the editor on a new command of a node, or on the saved one with this id. */
const openEditor = (el: HTMLElement): void => {
  const { project: node, id } = el.dataset
  const projects = store.get().scan?.projects ?? []
  const owner = id ? projects.find((project) => project.scripts.some((script) => script.saved?.id === id)) : projects.find((project) => project.path === node)
  if (!owner) return
  const { path, tool, target } = owner
  const saved = id ? owner.scripts.find((script) => script.saved?.id === id)?.saved : undefined
  // The editor has its place in the All tab.
  if (saved && store.get().tab !== 'all') show('all')
  void editor.open({ node: path, buildId: target.buildId, tool, module: target.module || null, ...(saved ?? { name: '', line: '' }) })
  editorBox.start()
}

// First paint shows the tabs and "Looking for builds…" before the worker answers.
paint(store.get())

/** Builds end outside the panel too: their time is asked for whenever the tab that shows it is looked at. */
const readTimes = (): void => {
  if (store.get().tab === 'frequent') void store.loadTimes()
}

/** One handler per action name; each gets the element that carries the data-* attributes. */
const actions: Record<string, (el: HTMLElement) => unknown> = {
  refresh: () => store.refresh().then(readTimes),
  tab: (el) => {
    store.setTab(el.dataset.tab as ViewTab)
    readTimes()
    loadOpen()
    if (store.get().tab === 'debug') void store.loadDebug()
  },
  times: () => store.toggleTimes(),
  toggle: (el) => store.toggleProject(el.dataset.project ?? ''),
  group: (el) => store.toggleGroup(el.dataset.group ?? ''),
  'section-node': (el) => store.toggleSectionNode(el.dataset.node ?? ''),
  'groups-open': () => store.setGroupsOpen(true),
  'groups-close': () => store.setGroupsOpen(false),
  activate: (el) => store.activate(el.dataset.key ?? '', el.dataset.project ?? '', el.dataset.script ?? ''),
  'run-row': (el) => store.runRow(el.dataset.key ?? ''),
  'debug-row': (el) => store.runRow(el.dataset.key ?? '', true),
  run: (el) => store.run(el.dataset.project ?? '', el.dataset.script ?? ''),
  'debug-run': (el) => store.run(el.dataset.project ?? '', el.dataset.script ?? '', true),
  stop: (el) => store.stop(el.dataset.key ?? ''),
  restart: (el) => store.restart(el.dataset.key ?? ''),
  focus: (el) => store.focus(el.dataset.key ?? ''),
  dismiss: (el) => store.dismiss(el.dataset.key ?? ''),
  keep: (el) => store.keep(el.dataset.key ?? ''),
  fix: (el) => store.fix(el.dataset.key ?? ''),
  pin: (el) => store.pin(el.dataset.key ?? '', el.dataset.pinned !== 'true'),
  'clear-usage': () => store.clearUsage(),
  'editor-new': openEditor,
  'editor-pick': (el) => editor.pick(Number(el.dataset.index)),
  'editor-save': () => editor.save(),
  'editor-run': () => editor.runOnce(),
  'editor-close': () => editor.close(),
  'command-edit': openEditor,
  'hooks-edit': (el) => {
    const key = el.dataset.key ?? ''
    if (store.get().hooksAt === key) return store.showHooks(null)
    hooksBox.open(key, store.hooksOf(key), store.folderOf(key), store.kindOf(key))
    store.showHooks(key)
    hooksBox.start()
  },
  'hooks-save': () => hooksBox.save(),
  'hooks-clear': () => hooksBox.clear(),
  'hooks-close': () => store.showHooks(null),
  'command-remove': (el) => store.removeCommand(el.dataset.id ?? ''),
  'tasks-refresh': (el) => store.refreshTasks(el.dataset.build ?? ''),
  'tasks-load': () => store.loadSearched(),
  'tasks-automatic': (el) => store.setAutomatic(el.dataset.build ?? '', el.dataset.on === 'true')
}

const threadOf = (el: HTMLElement): string => el.dataset.thread ?? ''
Object.assign(actions, {
  'debug-connect': (el) => store.debug.connect(el.dataset.id ?? ''),
  'debug-disconnect': (el) => store.debug.disconnect(el.dataset.id ?? ''),
  'debug-connection-new': () => {
    connectionBox.open()
    store.debug.showConnection('')
    connectionBox.start()
  },
  'debug-connection-edit': (el) => {
    const one = store.get().debug?.connections.find(({ id }) => id === el.dataset.id)
    if (!one) return
    connectionBox.open(one)
    store.debug.showConnection(one.id)
    connectionBox.start()
  },
  'debug-connection-save': () => connectionBox.submit(),
  'debug-connection-close': () => store.debug.showConnection(null),
  'debug-connection-remove': (el) => store.debug.removeConnection(el.dataset.id ?? ''),
  'debug-breakpoint-toggle': (el) => store.debug.setBreakpoint(el.dataset.id ?? '', { on: el.dataset.on !== 'true' }),
  'debug-breakpoint-pause': (el) => store.debug.setBreakpoint(el.dataset.id ?? '', { pause: el.dataset.pause === 'thread' ? 'all' : 'thread' }),
  'debug-breakpoint-remove': (el) => store.debug.removeBreakpoint(el.dataset.id ?? ''),
  'debug-breakpoint-open': (el) => store.debug.openBreakpoint(el.dataset.id ?? ''),
  'debug-worktree': () => store.debug.useWorktree(),
  'debug-mute': (el) => store.debug.mute(el.dataset.on !== 'true'),
  'debug-breakpoints-remove': () => store.debug.removeBreakpoints(),
  'debug-frame': (el) => store.debug.select(threadOf(el), Number(el.dataset.frame)),
  'debug-stack': () => store.debug.toggleFrames(),
  'debug-resume': (el) => store.debug.resume(threadOf(el)),
  'debug-resume-all': () => store.debug.resume(null),
  'debug-step': (el) => store.debug.step(threadOf(el), el.dataset.kind as StepKind),
  'debug-skip': (el) => store.debug.skip(threadOf(el)),
  'debug-variable': (el) => store.debug.toggleVariable(el.dataset.path ?? '', { id: el.dataset.object ?? '', tag: el.dataset.tag ?? '' })
} satisfies typeof actions)

const dispatch = (target: EventTarget | null): void => {
  const el = target instanceof Element ? target.closest<HTMLElement>('[data-action]') : null
  const action = el?.dataset.action
  if (el && action && actions[action]) void actions[action](el)
}

document.addEventListener('click', (event) => dispatch(event.target))
document.addEventListener('keydown', (event) => {
  const el = event.target as HTMLElement
  const move = store.get().tab === 'debug' ? moveOf(event) : null
  if (move) {
    event.preventDefault()
    const thread = store.get().debug?.current?.thread
    // A key held down would step past what the person wants to see.
    if (thread && !event.repeat) void (move === 'resume' ? store.debug.resume(thread) : store.debug.step(thread, move))
    return
  }
  if ((event.key === 'Enter' || event.key === ' ') && (el.classList?.contains('c-row') || el.classList?.contains('c-group_head') || el.classList?.contains('c-debug_variable'))) {
    if (event.key === ' ') event.preventDefault()
    dispatch(el)
  }
})
// The worker searches the modules' tasks (the panel does not hold them all).
let typing: ReturnType<typeof setTimeout> | undefined
const refilterSoon = (delay: number): void => {
  clearTimeout(typing)
  typing = setTimeout(() => void store.refilter(), delay)
}
search.addEventListener('input', () => {
  store.setQuery(search.value)
  refilterSoon(120)
})
search.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    search.value = ''
    store.setQuery('')
    refilterSoon(0)
  }
})

// Terminal open/close fires workspace.changed in bursts: rescan once things settle.
let timer: ReturnType<typeof setTimeout> | undefined
const refreshSoon = (delay = 150): void => {
  clearTimeout(timer)
  timer = setTimeout(() => {
    void store.refresh().then(readTimes)
    void store.loadDebug()
  }, delay)
}

const endedIn = (runner: RunnerState): string => runner.runs.filter((run) => run.finishedAt !== undefined).map((run) => run.id).join()
orca.plugin.on('runner.changed', async (runner) => {
  const before = endedIn(store.get().runner)
  if (runner) store.setRunner(runner)
  else await store.loadRunner()
  if (endedIn(store.get().runner) !== before) readTimes()
})
orca.plugin.on('debug.changed', (debug) => (debug ? store.setDebug(debug) : void store.loadDebug()))
// A click on the status bar item, or a breakpoint that stopped: it reaches a loaded panel as an event, and one it opens
// through its question.
const show = (tab: ViewTab): void => {
  search.value = ''
  store.show(tab)
  readTimes()
  loadOpen()
  if (tab === 'debug') void store.loadDebug()
}
// An agent's run: only when the person is not using the panel, which then has the keyboard's focus.
orca.plugin.on('panel.show', ({ tab }) => (tab === 'running' ? void store.showRunning(document.hasFocus()) : show(tab)))
void orca.plugin.request('panel.tab').then(
  ({ tab }) => tab && show(tab),
  () => undefined
)
// A build tool finished (or failed) listing a build's tasks, or started after a wait: show it.
orca.plugin.on('tasks.changed', () => {
  refreshSoon()
  void editor.refresh()
})
// Fires once on subscribe with the current context, then on each focus or terminal change. Agents rename
// their terminals all the time: a new title alone is no reason to scan the disk.
let context: string | undefined
orca.on('workspace.changed', (event) => {
  const { workspaceId, branch, displayName, terminals = [] } = event.context ?? {}
  const next = JSON.stringify([workspaceId, branch, displayName, terminals.map((terminal) => terminal.id).sort()])
  if (next === context) return
  context = next
  refreshSoon()
})
// The palette only repaints: the list stays as it is.
const readPalette = (): void => {
  orca.settings.get('palette').then(
    (value) => (document.documentElement.dataset.palette = paletteOf(value)),
    () => undefined
  )
}
readPalette()
orca.settings.onDidChange(({ key }) => (key === 'palette' ? readPalette() : refreshSoon()))
