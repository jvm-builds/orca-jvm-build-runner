// The Frequent and Running tabs: one section per worktree, with its scripts, then each build as the All tab orders
// them, with its rows in one list. The same task is listed under several worktrees, so a row does
// nothing when clicked: only its buttons do, and they name the worktree.
import { savedId } from '../core/command-line'
import { buildsOf } from '../core/sections'
import { hooksText, type Hooks } from '../core/hooks'
import { formatDuration, nameOf, outcomeOf, whereOf } from '../core/run-status'
import type { RunEntry, RunnerState, SectionBuild, SectionRow, WorktreeSection } from '../core/types'
import { agentMark, debugMark, empty, endText, esc, hooksButton, hooksMark, fixButton, hooksSlot, iconButton, testsMark } from './html'
import { ICONS, TOOL_ICONS } from './icons'

/** A command of the person's, saved or typed to run once, or a script, rather than a task. */
const isCommand = (row: SectionRow, run: RunEntry | undefined): boolean => row.tool === 'shell' || savedId(row.script) !== null || Boolean(run?.line)

/** The build's node shows the tool: a row shows what it is, as in the All tab, then how its run goes. */
const leadOf = (row: SectionRow, run: RunEntry | undefined): string => {
  const outcome = run && outcomeOf(run)
  if (run && !outcome) return '<span class="c-spinner"></span>'
  return outcome ? ICONS[({ success: 'check', failure: 'cross', stopped: 'stop' } as const)[outcome]] : isCommand(row, run) ? ICONS.terminal : ICONS.task
}

/** main.ts keeps the time of elements with data-since going. */
const metaOf = (row: SectionRow, run: RunEntry | undefined, now: number): string => {
  if (run && !outcomeOf(run)) return `<span class="c-row_meta" data-since="${run.startedAt}">${formatDuration(now - run.startedAt)}</span>`
  const text = run ? endText(run) : row.count > 0 ? `×${row.count}` : ''
  return text && `${testsMark(run)}<span class="c-row_meta"${run ? '' : ` title="Run ${row.count} times in this project"`}>${esc(text)}</span>`
}

export type TreeTab = 'frequent' | 'running'

/** The id of a node of a section, to keep it closed: each tab and each worktree has its own. */
export const sectionNodeId = (tab: TreeTab, section: Pick<WorktreeSection, 'path'>, node: string): string => `${tab}|${section.path}|${node}`

/**
 * What every row needs to know: the runs and the hooks by key, the row whose hooks are edited, and the time. And for
 * the nodes: the tab, those the person closed in it, and whether a search shows them all open.
 */
type Marks = {
  runs: ReadonlyMap<string, RunEntry>
  hooks: ReadonlyMap<string, Hooks>
  hooksAt: string | null
  now: number
  tab: TreeTab
  closed: ReadonlySet<string>
  searching: boolean
}

const sectionRow = (row: SectionRow, section: WorktreeSection, { runs, hooks: allHooks, hooksAt, now }: Marks): string => {
  const run = runs.get(row.key)
  const outcome = run ? outcomeOf(run) : null
  const running = run !== undefined && outcome === null
  const name = nameOf(row)
  const where = `${name} in ${section.name}`
  const data = `data-key="${esc(row.key)}"`
  const inDebug = run?.debug ? ' in debug' : ''
  // A command typed to run once is started again with ⟳; a script's JVMs cannot be given the debug option.
  const debugButton = row.tool !== 'shell' && !running && !(run?.line && !savedId(row.script)) ? iconButton('bug', 'debug-row', `Debug ${where}`, data, 'is-debug') : ''
  const controls = run
    ? (run.closed ? iconButton('close', 'dismiss', `Dismiss ${where}: its terminal was closed`, data) : iconButton('terminal', 'focus', `Go to the terminal of ${where}`, data)) +
      fixButton(run, where, data) +
      iconButton('reload', 'restart', running ? `Restart ${where}${inDebug}` : `Run ${where} again${inDebug}`, data) +
      debugButton +
      (running ? iconButton('stop', 'stop', `Stop ${where}`, data) : '')
    : iconButton('play', 'run-row', `Run ${where}`, data) + debugButton
  // The editor opens on the focused worktree's build; a saved command is the same one in every worktree.
  const id = section.current && !running ? savedId(row.script) : null
  const edit = id ? iconButton('edit', 'command-edit', `Edit ${name}`, `data-id="${esc(id)}"`, 'is-quiet') : ''
  // A command typed to run once is not kept until its star saves it, pinned.
  const once = Boolean(run?.line && !savedId(row.script))
  const pin = once
    ? iconButton('star', 'keep', `Keep ${name}: save it as a command, pinned in the Frequent tab`, data, 'is-quiet')
    : iconButton('star', 'pin', row.pinned ? `Unpin ${name}` : `Pin ${name}`, `${data} data-pinned="${row.pinned}"`, row.pinned ? 'is-pinned' : 'is-quiet')
  const hooks = allHooks.get(row.key)
  // A command typed to run once has nothing to keep them for.
  const around = once || running ? '' : hooksButton(hooks, where, data, hooks ? '' : 'is-quiet')
  const progress = run && outcome !== 'success' ? whereOf(run) : null
  const state = running ? ' is-running' : outcome ? { success: ' is-done', failure: ' is-failed', stopped: ' is-stopped' }[outcome] : ''
  return `
    <div class="c-row${state}" title="${esc([name, progress, row.command, ...hooksText(hooks), row.place].filter(Boolean).join('\n'))}">
      <span class="c-row_icon">${leadOf(row, run)}</span>
      <span class="c-row_name">${esc(name)}</span>${agentMark(run)}${running ? debugMark(run) : ''}${hooksMark(hooks)}
      <span class="c-row_desc">${esc(progress ?? row.place)}</span>
      ${metaOf(row, run, now)}
      <span class="c-row_actions">${controls}${edit}${around}${pin}</span>
    </div>${hooksSlot(row.key, hooksAt)}`
}

/** A node that opens and closes, as in the All tab. */
const nodeHtml = (kind: string, id: string, open: boolean, head: string, count: number, body: () => string): string => `
    <section class="c-group ${kind}${open ? ' is-open' : ''}">
      <div class="c-group_head" role="button" tabindex="0" data-action="section-node" data-node="${esc(id)}" aria-expanded="${open}">
        <span class="c-group_chev">${ICONS.chevron}</span>${head}
        <span class="c-group_count">${count}</span>
      </div>
      <div class="c-group_body">${open ? body() : ''}</div>
    </section>`

const nameHtml = (name: string, desc = ''): string => `<span class="c-group_name">${esc(name)}</span><span class="c-group_desc">${esc(desc)}</span>`

/** One build of a section and its rows, in the tab's order: a module's task says its module in its name. */
const buildHtml = (build: SectionBuild, rows: readonly SectionRow[], section: WorktreeSection, marks: Marks): string => {
  const id = sectionNodeId(marks.tab, section, build.id)
  const open = marks.searching || !marks.closed.has(id)
  const head = `<span class="c-group_icon">${TOOL_ICONS[build.tool]}</span>${nameHtml(build.name, build.tool === 'shell' ? '' : build.tool)}`
  return nodeHtml('c-build', id, open, head, rows.length, () => rows.map((row) => sectionRow(row, section, marks)).join(''))
}

const sectionHtml = (section: WorktreeSection, rows: readonly SectionRow[], marks: Marks): string => {
  // A row's build is in the section's: the others only in case, after them.
  const builds = [...section.builds, ...buildsOf(new Map(), rows).filter((one) => !section.builds.some((build) => build.id === one.id))]
    .map((build) => ({ build, some: rows.filter((row) => row.target.buildId === build.id) }))
    .filter(({ some }) => some.length > 0)
    // The scripts need no node of their own: their icon says what they are.
    .map(({ build, some }) => (build.tool === 'shell' ? some.map((row) => sectionRow(row, section, marks)).join('') : buildHtml(build, some, section, marks)))
  return `
  <section class="c-tree${section.current ? ' is-current' : ''}">
    <div class="c-tree_head" title="${esc(section.path)}">
      <span class="c-tree_icon">${ICONS.branch}</span>
      <span class="c-tree_name">${esc(section.name)}</span>
      <span class="c-tree_hint">${esc(section.hint)}</span>
    </div>
    ${builds.join('') || '<div class="c-tree_none">Run or pin a task and it shows up here.</div>'}
  </section>`
}

/** What a search looks in: the row, and the nodes it sits under. */
const matching = (section: WorktreeSection, needle: string): SectionRow[] =>
  section.rows.filter((row) => {
    const build = section.builds.find((one) => one.id === row.target.buildId)
    return [section.name, build?.name ?? '', row.projectName, nameOf(row), row.place, row.command].some((text) => text.toLowerCase().includes(needle))
  })

/** How the tree shows: the nodes the person closed (ids from sectionNodeId), and the row whose run options are open. */
export type TreeOptions = { closed?: readonly string[]; hooksAt?: string | null }

const marksOf = (tab: TreeTab, { runs, hooks }: RunnerState, { closed = [], hooksAt = null }: TreeOptions, searching = false): Marks => ({
  runs: new Map(runs.map((run) => [run.key, run])),
  hooks: new Map(hooks.map(({ key, ...one }) => [key, one])),
  hooksAt,
  now: Date.now(),
  tab,
  closed: new Set(closed),
  searching
})

export const frequentView = (runner: RunnerState, query: string, options: TreeOptions = {}): string => {
  const { sections } = runner
  const needle = query.trim().toLowerCase()
  const shown = sections.map((section) => ({ section, rows: needle ? matching(section, needle) : section.rows }))
  if (shown.every(({ rows }) => rows.length === 0)) {
    return needle ? empty('No matching tasks', 'Try another name, command or worktree.') : empty('Nothing here yet', 'Run or pin tasks and they show up here.')
  }
  const marks = marksOf('frequent', runner, options, needle !== '')
  const html = shown.filter(({ rows }) => !needle || rows.length > 0).map(({ section, rows }) => sectionHtml(section, rows, marks))
  const counted = sections.some((section) => section.rows.some((row) => row.count > 0))
  return html.join('') + (counted ? '<div class="c-footer"><button class="c-link_btn" data-action="clear-usage">Reset run counts</button></div>' : '')
}

export const runningView = (runner: RunnerState, options: TreeOptions = {}): string => {
  const { sections } = runner
  const marks = marksOf('running', runner, options)
  const html = sections
    .map((section) => ({ section, rows: section.rows.filter((row) => marks.runs.has(row.key)) }))
    .filter(({ rows }) => rows.length > 0)
    .map(({ section, rows }) => sectionHtml(section, rows, marks))
  return html.join('') || empty('No tasks running', 'Tasks you or your agents start show up here.')
}
