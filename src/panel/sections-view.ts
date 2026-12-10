// The Frequent and Running tabs: one section per worktree. The same task is listed under several of them,
// so a row does nothing when clicked: only its buttons do, and they name the worktree.
import { progressOf, savedId } from '../core/command-line'
import { formatDuration, nameOf, outcomeOf } from '../core/run-status'
import type { RunEntry, RunnerState, SectionRow, WorktreeSection } from '../core/types'
import { empty, endText, esc, iconButton } from './html'
import { ICONS, TOOL_ICONS } from './icons'

const leadOf = (row: SectionRow, run: RunEntry | undefined): string => {
  const outcome = run && outcomeOf(run)
  if (run && !outcome) return '<span class="c-spinner"></span>'
  return outcome === 'success' ? ICONS.check : outcome === 'failure' ? ICONS.cross : TOOL_ICONS[row.tool]
}

/** main.ts keeps the time of elements with data-since going. */
const metaOf = (row: SectionRow, run: RunEntry | undefined, now: number): string => {
  if (run && !outcomeOf(run)) return `<span class="c-row_meta" data-since="${run.startedAt}">${formatDuration(now - run.startedAt)}</span>`
  const text = run ? endText(run) : row.count > 0 ? `×${row.count}` : ''
  return text && `<span class="c-row_meta"${run ? '' : ` title="Run ${row.count} times in this project"`}>${esc(text)}</span>`
}

/** What every row needs to know: the runs by key, and the time. */
type Marks = { runs: ReadonlyMap<string, RunEntry>; now: number }

const sectionRow = (row: SectionRow, section: WorktreeSection, { runs, now }: Marks): string => {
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
  const pin = run?.line && !savedId(row.script) ? '' : iconButton('star', 'pin', row.pinned ? `Unpin ${name}` : `Pin ${name}`, `${data} data-pinned="${row.pinned}"`, row.pinned ? 'is-pinned' : 'is-quiet')
  const progress = run && outcome !== 'success' ? progressOf(run) : null
  const state = running ? ' is-running' : outcome ? { success: ' is-done', failure: ' is-failed', stopped: ' is-stopped' }[outcome] : ''
  return `
    <div class="c-row${state}" title="${esc([name, progress, row.command, row.place].filter(Boolean).join('\n'))}">
      <span class="c-row_icon">${leadOf(row, run)}</span>
      <span class="c-row_name">${esc(name)}</span>
      <span class="c-row_desc">${esc(progress ?? row.place)}</span>
      ${metaOf(row, run, now)}
      <span class="c-row_actions">${controls}${edit}${pin}</span>
    </div>`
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

const marksOf = (runs: readonly RunEntry[]): Marks => ({ runs: new Map(runs.map((run) => [run.key, run])), now: Date.now() })

export const frequentView = ({ sections, runs }: RunnerState, query: string): string => {
  const needle = query.trim().toLowerCase()
  const shown = sections.map((section) => ({ section, rows: needle ? matching(section, needle) : section.rows }))
  if (shown.every(({ rows }) => rows.length === 0)) {
    return needle ? empty('No matching tasks', 'Try another name, command or worktree.') : empty('Nothing here yet', 'Run or pin tasks and they show up here.')
  }
  const marks = marksOf(runs)
  const html = shown.filter(({ rows }) => !needle || rows.length > 0).map(({ section, rows }) => sectionHtml(section, rows, marks))
  const counted = sections.some((section) => section.rows.some((row) => row.count > 0))
  return html.join('') + (counted ? '<div class="c-footer"><button class="c-link_btn" data-action="clear-usage">Reset run counts</button></div>' : '')
}

export const runningView = ({ sections, runs }: RunnerState): string => {
  const marks = marksOf(runs)
  const html = sections
    .map((section) => ({ section, rows: section.rows.filter((row) => marks.runs.has(row.key)) }))
    .filter(({ rows }) => rows.length > 0)
    .map(({ section, rows }) => sectionHtml(section, rows, marks))
  return html.join('') || empty('No tasks running', 'Tasks you start from this panel show up here.')
}
