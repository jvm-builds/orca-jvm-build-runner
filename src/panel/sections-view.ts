// The Frequent and Running tabs: one section per worktree. The same task is listed under several of them,
// so a row does nothing when clicked: only its buttons do, and they name the worktree.
import { savedId } from '../core/command-line'
import { hooksText, type Hooks } from '../core/hooks'
import { formatDuration, nameOf, outcomeOf, whereOf } from '../core/run-status'
import type { RunEntry, RunnerState, SectionRow, WorktreeSection } from '../core/types'
import { agentMark, empty, endText, esc, hooksButton, hooksMark, hooksSlot, iconButton } from './html'
import { ICONS, TOOL_ICONS } from './icons'

const leadOf = (row: SectionRow, run: RunEntry | undefined): string => {
  const outcome = run && outcomeOf(run)
  if (run && !outcome) return '<span class="c-spinner"></span>'
  return outcome ? ICONS[({ success: 'check', failure: 'cross', stopped: 'stop' } as const)[outcome]] : TOOL_ICONS[row.tool]
}

/** main.ts keeps the time of elements with data-since going. */
const metaOf = (row: SectionRow, run: RunEntry | undefined, now: number): string => {
  if (run && !outcomeOf(run)) return `<span class="c-row_meta" data-since="${run.startedAt}">${formatDuration(now - run.startedAt)}</span>`
  const text = run ? endText(run) : row.count > 0 ? `×${row.count}` : ''
  return text && `<span class="c-row_meta"${run ? '' : ` title="Run ${row.count} times in this project"`}>${esc(text)}</span>`
}

/** What every row needs to know: the runs and the hooks by key, the row whose hooks are edited, and the time. */
type Marks = { runs: ReadonlyMap<string, RunEntry>; hooks: ReadonlyMap<string, Hooks>; hooksAt: string | null; now: number }

const sectionRow = (row: SectionRow, section: WorktreeSection, { runs, hooks: allHooks, hooksAt, now }: Marks): string => {
  const run = runs.get(row.key)
  const outcome = run ? outcomeOf(run) : null
  const running = run !== undefined && outcome === null
  const name = nameOf(row)
  const where = `${name} in ${section.name}`
  const data = `data-key="${esc(row.key)}"`
  const controls = run
    ? iconButton('terminal', 'focus', `Go to the terminal of ${where}`, data) +
      iconButton('reload', 'restart', running ? `Restart ${where}` : `Run ${where} again`, data) +
      (running ? iconButton('stop', 'stop', `Stop ${where}`, data) : '')
    : iconButton('play', 'run-row', `Run ${where}`, data)
  // The editor opens on the focused worktree's build; a saved command is the same one in every worktree.
  const id = section.current && !running ? savedId(row.script) : null
  const edit = id ? iconButton('edit', 'command-edit', `Edit ${name}`, `data-id="${esc(id)}"`, 'is-quiet') : ''
  // A command typed to run once is not kept: there is nothing to pin.
  const once = Boolean(run?.line && !savedId(row.script))
  const pin = once ? '' : iconButton('star', 'pin', row.pinned ? `Unpin ${name}` : `Pin ${name}`, `${data} data-pinned="${row.pinned}"`, row.pinned ? 'is-pinned' : 'is-quiet')
  const hooks = allHooks.get(row.key)
  // A command typed to run once has nothing to keep them for. A script can chain commands itself: only the room is kept, so that the buttons line up.
  const around = once || running ? '' : row.tool === 'shell' ? '<span class="c-row_btn"></span>' : hooksButton(hooks, where, data, hooks ? '' : 'is-quiet')
  const progress = run && outcome !== 'success' ? whereOf(run) : null
  const state = running ? ' is-running' : outcome ? { success: ' is-done', failure: ' is-failed', stopped: ' is-stopped' }[outcome] : ''
  return `
    <div class="c-row${state}" title="${esc([name, progress, row.command, ...hooksText(hooks), row.place].filter(Boolean).join('\n'))}">
      <span class="c-row_icon">${leadOf(row, run)}</span>
      <span class="c-row_name">${esc(name)}</span>${agentMark(run)}${hooksMark(hooks)}
      <span class="c-row_desc">${esc(progress ?? row.place)}</span>
      ${metaOf(row, run, now)}
      <span class="c-row_actions">${controls}${edit}${around}${pin}</span>
    </div>${hooksSlot(row.key, hooksAt)}`
}

const sectionHtml = (section: WorktreeSection, rows: readonly SectionRow[], marks: Marks): string => `
  <section class="c-tree${section.current ? ' is-current' : ''}">
    <div class="c-tree_head" title="${esc(section.path)}">
      <span class="c-tree_icon">${ICONS.branch}</span>
      <span class="c-tree_name">${esc(section.name)}</span>
      <span class="c-tree_hint">${esc(section.hint)}</span>
    </div>
    ${rows.map((row) => sectionRow(row, section, marks)).join('') || '<div class="c-tree_none">Run or pin a task and it shows up here.</div>'}
  </section>`

const matching = (section: WorktreeSection, needle: string): SectionRow[] =>
  section.rows.filter((row) => [section.name, nameOf(row), row.place, row.command].some((text) => text.toLowerCase().includes(needle)))

const marksOf = (runs: readonly RunEntry[], hooks: RunnerState['hooks'], hooksAt: string | null): Marks => ({
  runs: new Map(runs.map((run) => [run.key, run])),
  hooks: new Map(hooks.map(({ key, ...one }) => [key, one])),
  hooksAt,
  now: Date.now()
})

export const frequentView = ({ sections, runs, hooks }: RunnerState, query: string, hooksAt: string | null = null): string => {
  const needle = query.trim().toLowerCase()
  const shown = sections.map((section) => ({ section, rows: needle ? matching(section, needle) : section.rows }))
  if (shown.every(({ rows }) => rows.length === 0)) {
    return needle ? empty('No matching tasks', 'Try another name, command or worktree.') : empty('Nothing here yet', 'Run or pin tasks and they show up here.')
  }
  const marks = marksOf(runs, hooks, hooksAt)
  const html = shown.filter(({ rows }) => !needle || rows.length > 0).map(({ section, rows }) => sectionHtml(section, rows, marks))
  const counted = sections.some((section) => section.rows.some((row) => row.count > 0))
  return html.join('') + (counted ? '<div class="c-footer"><button class="c-link_btn" data-action="clear-usage">Reset run counts</button></div>' : '')
}

export const runningView = ({ sections, runs, hooks }: RunnerState, hooksAt: string | null = null): string => {
  const marks = marksOf(runs, hooks, hooksAt)
  const html = sections
    .map((section) => ({ section, rows: section.rows.filter((row) => marks.runs.has(row.key)) }))
    .filter(({ rows }) => rows.length > 0)
    .map(({ section, rows }) => sectionHtml(section, rows, marks))
  return html.join('') || empty('No tasks running', 'Tasks you or your agents start show up here.')
}
