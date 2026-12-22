// Pure render functions: state in, HTML string out. The All tab is here, the two others in sections-view.ts.
import { placeText } from '../core/build'
import { shortLine } from '../core/command-line'
import { filterProjects } from '../core/filter'
import { hooksText, type Hooks } from '../core/hooks'
import { outcomeOf, whereOf } from '../core/run-status'
import { scriptKey } from '../core/runner-state'
import type { BuildInfo, RunEntry, ScriptInfo, RunTool, ScriptProject, Tool } from '../core/types'
import { agentMark, askButton, debugMark, empty, endText, esc, hooksButton, hooksMark, fixButton, hooksSlot, iconButton, listAllButton, testsMark } from './html'
import { debugView } from './debug-view'
import { ICONS, TOOL_ICONS, type IconName } from './icons'
import { frequentView, runningView } from './sections-view'
import { timesView } from './times-view'
import { groupId, isBuildOpen, isGroupOpen, isTasksOpen, tasksNodeId, unloadedBuilds, type PanelState, type ViewTab } from './store'

/** The grey text of a row: the steps of a saved command, else which modules have the task. Its group heads it. */
const describe = (script: ScriptInfo, tool: RunTool): string => (script.saved ? shortLine(script.saved.line, tool) : placeText(script))

/** The whole command a click runs: the task, with what runs before and after it. */
const tooltip = (project: ScriptProject, script: ScriptInfo, progress: string | null, hooks: Hooks | undefined): string => {
  const [first, ...rest] = hooksText(hooks)
  const around = hooks?.before ? [first, script.command, ...rest] : [script.command, first, ...rest]
  const lines = [script.saved?.name ?? script.name, progress, script.description, ...around]
  if (!project.target.module && !script.saved) lines.push('Runs in every module that has this task.')
  return lines.filter(Boolean).join('\n')
}

/** What a row shows once it ran: running, then how it ended. Before that, what it is. */
const stateIcon = (outcome: ReturnType<typeof outcomeOf>): string => (outcome ? ICONS[({ success: 'check', failure: 'cross', stopped: 'stop' } as const)[outcome]] : ICONS.pause)

type RowOptions = { project: ScriptProject; script: ScriptInfo; run?: RunEntry; pinned: boolean; asking: string | null; hooks?: Hooks; hooksAt: string | null }

const scriptRow = ({ project, script, run, pinned, asking, hooks, hooksAt }: RowOptions): string => {
  const { saved } = script
  const key = scriptKey(project.path, script.name)
  const data = `data-key="${esc(key)}" data-project="${esc(project.path)}" data-script="${esc(script.name)}"`
  const name = saved?.name ?? script.name
  const label = `${name} (${project.name})`
  const outcome = run ? outcomeOf(run) : null
  const finished = outcome !== null
  const inDebug = run?.debug ? ' in debug' : ''
  // A script's JVMs are not started by Gradle or Maven: nothing can give them the debug option.
  const debugButton = project.tool !== 'shell' && (!run || finished) ? iconButton('bug', 'debug-run', `Debug ${label}`, data, 'is-debug') : ''
  const runControls = run
    ? (run.closed ? iconButton('close', 'dismiss', `Dismiss ${label}: its terminal was closed`, data) : iconButton('terminal', 'focus', `Focus terminal: ${label}`, data)) +
      fixButton(run, label, data) +
      iconButton('reload', 'restart', finished ? `Run ${label} again${inDebug}` : `Restart ${label}${inDebug}`, data) +
      debugButton +
      (finished ? '' : iconButton('stop', 'stop', `Stop ${label}`, data))
    : iconButton('play', 'run', `Run ${label}`, data) + debugButton
  const pinButton = iconButton('star', 'pin', pinned ? `Unpin ${label}` : `Pin ${label}`, `${data} data-pinned="${pinned}"`, pinned ? 'is-pinned' : '')
  const deleting = saved !== undefined && asking === saved.id
  // Not while it runs: a narrow sidebar has no room for six buttons.
  const ofCommand = saved && (!run || finished)
    ? iconButton('edit', 'command-edit', `Edit ${name}`, `data-id="${esc(saved.id)}"`) +
      askButton('trash', 'command-remove', `Delete ${name}`, `data-id="${esc(saved.id)}"`, deleting, 'Delete?')
    : ''
  const around = !run || finished ? hooksButton(hooks, label, `data-key="${esc(key)}"`) : ''
  const progress = run && outcome !== 'success' ? whereOf(run) : null
  const state = !run ? '' : ` is-running${outcome ? { success: ' is-done', failure: ' is-failed', stopped: ' is-stopped' }[outcome] : ''}`
  const icon = run ? stateIcon(outcome) : saved || project.tool === 'shell' ? ICONS.terminal : ICONS.task
  return `
    <div class="c-row${state}${deleting ? ' is-asking' : ''}${pinned ? ' is-pinned' : ''}" role="button" tabindex="0" data-action="activate" ${data}
      title="${esc(tooltip(project, script, progress, hooks))}">
      <span class="c-row_icon">${icon}</span>
      <span class="c-row_name">${esc(name)}</span>${agentMark(run)}${run && !finished ? debugMark(run) : ''}${hooksMark(hooks)}
      <span class="c-row_desc">${esc(progress ?? describe(script, project.tool))}</span>
      ${run && finished ? `${testsMark(run)}<span class="c-row_meta">${esc(endText(run))}</span>` : ''}
      <span class="c-row_actions">${runControls}${ofCommand}${around}${pinButton}</span>
    </div>${hooksSlot(key, hooksAt)}`
}

export { filterProjects }

type Marks = { runs: Map<string, RunEntry>; pins: Set<string>; asking: string | null; hooks: Map<string, Hooks>; hooksAt: string | null }

const rows = (project: ScriptProject, marks: Marks, scripts = project.scripts): string =>
  scripts
    .map((script) => {
      const key = scriptKey(project.path, script.name)
      return scriptRow({ project, script, run: marks.runs.get(key), pinned: marks.pins.has(key), asking: marks.asking, hooks: marks.hooks.get(key), hooksAt: marks.hooksAt })
    })
    .join('')

/**
 * Gradle's tasks by group, sorted by name as IntelliJ shows them. Tasks without one are "other", as Gradle lists them.
 * Null when there is only one group: until Gradle lists the tasks, and for Maven, which has none.
 */
export const taskGroups = (project: ScriptProject, scripts: readonly ScriptInfo[]): [string, ScriptInfo[]][] | null => {
  if (project.tool !== 'gradle') return null
  const groups = new Map<string, ScriptInfo[]>()
  for (const script of scripts) {
    const name = script.group?.toLowerCase() || 'other'
    const tasks = groups.get(name)
    if (tasks) tasks.push(script)
    else groups.set(name, [script])
  }
  return groups.size > 1 ? [...groups].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : null
}

/** The tasks of a node, in their groups when there are several. A search shows the groups it matches open. */
const groupedRows = (state: PanelState, project: ScriptProject, marks: Marks, scripts: ScriptInfo[], searching: boolean): string => {
  const groups = taskGroups(project, scripts)
  if (!groups) return rows(project, marks, scripts)
  return groups
    .map(([name, tasks]) => {
      const id = groupId(project.path, name)
      const open = searching || isGroupOpen(state, id)
      return `
        <section class="c-group c-tasks${open ? ' is-open' : ''}">
          <div class="c-group_head" role="button" tabindex="0" data-action="group" data-group="${esc(id)}" aria-expanded="${open}">
            <span class="c-group_chev">${ICONS.chevron}</span>
            <span class="c-group_icon is-folder">${ICONS.folder}</span>
            <span class="c-group_name">${esc(name)}</span>
            <span class="c-group_desc"></span>
            <span class="c-group_count">${tasks.length}</span>
          </div>
          <div class="c-group_body">${open ? rows(project, marks, tasks) : ''}</div>
        </section>`
    })
    .join('')
}

const isSearching = (state: Pick<PanelState, 'query'>): boolean => state.query.trim() !== ''

const headButton = (icon: IconName, action: string, label: string, data: string): string =>
  `<button class="c-row_btn" data-action="${action}" ${data} title="${esc(label)}" aria-label="${esc(label)}">${ICONS[icon]}</button>`

/** Where main.ts puts the command editor when it is open under this node. */
const editorSlot = (state: PanelState, project: ScriptProject): string => (state.editorAt === project.path ? '<div data-editor></div>' : '')

/** "flyway-maven-plugin", or "8 plugins" with their names in the tooltip. */
const pluginsText = (names: readonly string[]): string =>
  names.length === 1 ? esc(names[0]) : `<span title="${esc(names.join('\n'))}">${names.length} plugins</span>`

/** What the panel says about a build's task list: on the header and, at more length, above the tasks. */
type ListTexts = Record<Exclude<BuildInfo['tasks'], 'listed'>, { head: string; text: (build: BuildInfo) => string }>

/** What can be clicked until Gradle answers. */
const meanwhile = ({ listedAt }: BuildInfo): string => (listedAt ? 'Until it answers, this is its last list.' : 'Until it answers, the tasks come from the build files.')

const LIST_TEXTS: Record<Tool, ListTexts> = {
  gradle: {
    files: { head: 'tasks from build files', text: () => 'Basic tasks, read from the build files.' },
    waiting: { head: 'waiting to load…', text: (build) => `Gradle will be asked for every task: one build at a time, once the build files are still. ${meanwhile(build)}` },
    loading: { head: 'Loading tasks…', text: (build) => `Asking Gradle for every task… ${meanwhile(build)}` },
    error: {
      head: 'task listing failed',
      text: (build) =>
        `<strong>Gradle could not list the tasks${build.error ? '' : ' the last time'}.</strong> ${build.listedAt ? 'Showing the last list.' : 'Showing tasks from the build files.'}${build.auto === 'on' ? ' It is not asked again until you say so, or the build files change.' : ''}`
    }
  },
  maven: {
    files: { head: 'some goals missing', text: ({ missing }) => `The goals of ${pluginsText(missing)} are not listed: Maven has not downloaded ${missing.length === 1 ? 'it' : 'them'} yet.` },
    // Maven never waits: it is only asked when the person clicks.
    waiting: { head: 'waiting to load…', text: () => '' },
    loading: { head: 'Loading goals…', text: () => 'Maven is downloading the missing plugins… Their goals show once it is done.' },
    error: { head: 'some goals missing', text: ({ missing }) => `<strong>Maven did not bring every plugin.</strong> The goals of ${pluginsText(missing)} are not listed.` }
  }
}

const automaticButton = (build: BuildInfo, on: boolean, text: string): string =>
  `<button class="c-link_btn" data-action="tasks-automatic" data-build="${esc(build.id)}" data-on="${on}" title="For this build, in all worktrees of the project">${text}</button>`

const buildStatus = (build: BuildInfo): string => {
  const { tool, id, tasks } = build
  const again = build.auto === 'manual' ? automaticButton(build, true, 'Load automatically') : ''
  if (tasks === 'listed') {
    const stale = build.stale ? 'The build files changed: tasks may be out of date. Click ↻ to ask Gradle again.' : ''
    const text = stale || (again && 'The tasks of this build only load when you ask.')
    return text ? `<div class="c-build_status">${[text, again].filter(Boolean).join(' ')}</div>` : ''
  }
  const text = LIST_TEXTS[tool][tasks].text(build)
  if (tasks === 'error') {
    const stop = build.auto === 'on' ? automaticButton(build, false, 'Stop loading this build automatically') : again
    const output = build.error ? `<pre>${esc(build.error)}</pre>` : ''
    return `<div class="c-build_status is-danger">${text}<div class="c-build_choices">${listAllButton(tool, id, 'Try again')}${stop}</div>${output}</div>`
  }
  const buttons = tasks === 'files' ? [listAllButton(tool, id), again] : tasks === 'waiting' ? [listAllButton(tool, id, 'Load now')] : []
  return `<div class="c-build_status">${[text, ...buttons].filter(Boolean).join(' ')}</div>`
}

const SPINNER = '<span class="c-spinner" aria-hidden="true"></span>'

/** What the header says about the task list, open or closed. */
const listHead = (state: PanelState, build: BuildInfo): string => {
  if (build.tasks === 'listed') return build.stale ? 'out of date' : ''
  if (build.tasks === 'files' && build.due && !isBuildOpen(state, build)) return 'loads when opened'
  return LIST_TEXTS[build.tool][build.tasks].head
}

/** A search only finds what is loaded: says which builds are not, above the results. */
const searchNote = (builds: readonly BuildInfo[]): string => {
  const unloaded = unloadedBuilds(builds).length
  const coming = builds.filter((build) => build.listedAt === null && build.tool === 'gradle' && (build.tasks === 'loading' || build.tasks === 'waiting')).length
  const named = (count: number): string => (count === 1 ? '1 build' : `${count} builds`)
  if (unloaded > 0) {
    const text = unloaded === 1 ? '1 build is not loaded yet: only its basic tasks are searched.' : `${unloaded} builds are not loaded yet: only their basic tasks are searched.`
    return `<div class="c-build_status is-note">${text} <button class="c-link_btn" data-action="tasks-load" title="Asks Gradle for every task, one build at a time">Load ${unloaded === 1 ? 'it' : 'them'}</button></div>`
  }
  return coming > 0 ? `<div class="c-build_status is-note">${SPINNER}Loading the tasks of ${named(coming)}: more may match.</div>` : ''
}

const buildSection = (state: PanelState, build: BuildInfo, nodes: ScriptProject[], marks: Marks, searching: boolean): string => {
  const [wide, ...modules] = nodes
  if (!wide) return ''
  const open = searching || isBuildOpen(state, build)
  const loading = build.tasks === 'loading'
  const folder = build.relPath === '.' || build.relPath === build.name ? '' : build.relPath
  const about = [folder, build.wrapperDir ? '' : 'no wrapper']
  // A narrow sidebar cuts the end off: what goes on comes first.
  const status = (loading ? [listHead(state, build), ...about] : [...about, listHead(state, build)]).filter(Boolean).join(' · ')
  const buildData = `data-build="${esc(build.id)}"`
  const moduleHtml = modules
    .map((module) => {
      const moduleOpen = searching || state.collapsed.includes(module.path)
      return `
        <section class="c-group c-module${moduleOpen ? ' is-open' : ''}">
          <div class="c-group_head" role="button" tabindex="0" data-action="toggle" data-project="${esc(module.path)}" aria-expanded="${moduleOpen}" title="${esc(module.relPath)}">
            <span class="c-group_chev">${ICONS.chevron}</span>
            <span class="c-group_name">${esc(module.name)}</span>
            <span class="c-group_desc">${esc(module.relPath)}</span>
            <span class="c-group_actions">${headButton('terminal', 'editor-new', `New command with tasks of ${module.name}…`, `data-project="${esc(module.path)}"`)}</span>
            <span class="c-group_count">${searching ? module.scripts.length : (module.taskCount ?? module.scripts.length)}</span>
          </div>
          ${editorSlot(state, module)}
          <div class="c-group_body">${moduleOpen ? groupedRows(state, module, marks, module.scripts, searching) : ''}</div>
        </section>`
    })
    .join('')
  const count = searching ? `${modules.length}/${build.moduleCount}` : String(build.moduleCount)
  const saved = wide.scripts.filter((script) => script.saved)
  const tasks = wide.scripts.filter((script) => !script.saved)
  // With modules, the build's tasks have a node of their own above them, as IntelliJ shows it.
  const tasksId = tasksNodeId(build.id)
  const tasksOpen = searching || isTasksOpen(state, build.id)
  const tasksHtml =
    build.moduleCount === 0
      ? groupedRows(state, wide, marks, tasks, searching)
      : tasks.length === 0
        ? ''
        : `
        <section class="c-group c-module c-wide${tasksOpen ? ' is-open' : ''}">
          <div class="c-group_head" role="button" tabindex="0" data-action="toggle" data-project="${esc(tasksId)}" aria-expanded="${tasksOpen}" title="Every task of the build: each runs in every module that has it">
            <span class="c-group_chev">${ICONS.chevron}</span>
            <span class="c-group_name">Tasks</span>
            <span class="c-group_desc"></span>
            <span class="c-group_count">${tasks.length}</span>
          </div>
          <div class="c-group_body">${tasksOpen ? groupedRows(state, wide, marks, tasks, searching) : ''}</div>
        </section>`
  // Maven's goals are read anew with each look at the files: only a failure is worth another try.
  const again = build.tasks === 'error' || (build.tasks === 'listed' && build.tool === 'gradle')
  return `
    <section class="c-group c-build${open ? ' is-open' : ''}">
      <div class="c-group_head" role="button" tabindex="0" data-action="toggle" data-project="${esc(wide.path)}" aria-expanded="${open}" title="${esc(build.id)}">
        <span class="c-group_chev">${ICONS.chevron}</span>
        <span class="c-group_icon">${TOOL_ICONS[build.tool]}</span>
        <span class="c-group_name">${esc(build.name)}</span>
        ${loading ? SPINNER : ''}
        <span class="c-group_desc">${esc(status || build.tool)}</span>
        <span class="c-group_actions">
          ${again ? headButton('refresh', 'tasks-refresh', build.tool === 'gradle' ? 'Ask Gradle for every task again' : 'Have Maven download the missing plugins again', buildData) : ''}
        </span>
        <button class="c-new_btn" data-action="editor-new" data-project="${esc(wide.path)}" title="${esc(`Save a command for ${build.name}, or run one once`)}"><span class="c-new_icon">${ICONS.plus}</span>New command</button>
        <span class="c-group_count" title="${esc(`${build.moduleCount} modules`)}">${count}</span>
      </div>
      ${editorSlot(state, wide)}
      ${saved.length > 0 ? `<div class="c-group_body c-mine"><div class="c-mine_head">My commands</div>${rows(wide, marks, saved)}</div>` : ''}
      <div class="c-group_body">${open ? buildStatus(build) + tasksHtml + moduleHtml : ''}</div>
    </section>`
}

/** The scripts of the worktree, above its builds: without any, only what adds one. */
const scriptsSection = (state: PanelState, node: ScriptProject, marks: Marks, searching: boolean): string => {
  const open = searching || isBuildOpen(state, { id: node.path, moduleCount: 0 })
  const data = `data-project="${esc(node.path)}"`
  return `
    <section class="c-group c-build${open ? ' is-open' : ''}">
      <div class="c-group_head" role="button" tabindex="0" data-action="toggle" ${data} aria-expanded="${open}" title="Commands of your own, run from the worktree's folder">
        <span class="c-group_chev">${ICONS.chevron}</span>
        <span class="c-group_icon">${TOOL_ICONS.shell}</span>
        <span class="c-group_name">${esc(node.name)}</span>
        <span class="c-group_desc"></span>
        <button class="c-new_btn" data-action="editor-new" ${data} title="Save a command of your own, such as one that starts a server"><span class="c-new_icon">${ICONS.plus}</span>New script</button>
        <span class="c-group_count">${node.scripts.length}</span>
      </div>
      ${editorSlot(state, node)}
      <div class="c-group_body">${open ? rows(node, marks) : ''}</div>
    </section>`
}

const isWide = (project: ScriptProject): boolean => project.target.module === ''

const allView = (state: PanelState, marks: Marks): string => {
  const { projects = [], builds = [], truncated } = state.scan ?? {}
  const searching = isSearching(state)
  // Modules carry only the tasks the worker sent: those of open ones, and what the search matches.
  const found = filterProjects(projects, state.query)
  const html = builds.map((build) => {
    const nodes = found.filter((project) => project.target.buildId === build.id)
    if (nodes.length === 0) return ''
    // The build keeps its header while searching, even when only modules match.
    const all = projects.find((project) => project.target.buildId === build.id && isWide(project))
    const head = nodes.find(isWide) ?? (all && { ...all, scripts: [] })
    return head ? buildSection(state, build, [head, ...nodes.filter((node) => !isWide(node))], marks, searching) : ''
  })
  const scripts = found.find((project) => project.tool === 'shell')
  if (scripts) html.unshift(scriptsSection(state, scripts, marks, searching))
  if (truncated) html.push('<div class="c-build_status">Too many matches: some module tasks are not shown. Refine the search or open a module.</div>')
  if (searching) html.unshift(searchNote(builds))
  if (html.slice(searching ? 1 : 0).some(Boolean)) return html.join('')
  return searching
    ? html[0] + empty('No matching tasks', 'Try another name, command or task group.')
    : empty('No Gradle or Maven build found', 'There is no settings.gradle, build.gradle or pom.xml here, as deep as the setting "Folder scan depth" looks.')
}

export const renderTabs = (state: PanelState): string => {
  // The badge counts what still runs; finished runs stay listed until their terminal is closed.
  const count = state.runner.runs.filter((run) => run.finishedAt === undefined).length
  const tabs: [ViewTab, string, IconName][] = [['all', 'All', 'listTree'], ['frequent', 'Frequent', 'star'], ['running', 'Running', 'playCircle'], ['debug', 'Debug', 'bug']]
  return tabs
    .map(([id, label, icon]) => {
      const paused = state.debug?.stops.length ?? 0
      const badge =
        id === 'running' && count > 0
          ? `<span class="c-tabs_count">${count}</span>`
          : id === 'debug' && paused > 0
            ? `<span class="c-tabs_count is-paused" title="Paused">${paused}</span>`
            : ''
      return `<button class="c-tabs_btn${state.tab === id ? ' is-active' : ''}" role="tab" aria-selected="${state.tab === id}" data-action="tab" data-tab="${id}"><span class="c-tabs_icon">${ICONS[icon]}</span>${label}${badge}</button>`
    })
    .join('')
}

/** The header buttons that open or close builds, Tasks and every task group (and modules, when closing): only in the All tab, and not during a search, which opens them all. */
export const groupTools = (state: Pick<PanelState, 'tab' | 'query'>): { hidden: boolean; disabled: boolean; titles: [string, string] } => {
  const disabled = isSearching(state)
  return { hidden: state.tab !== 'all', disabled, titles: disabled ? ['Clear the search first', 'Clear the search first'] : ['Open builds, Tasks and all task groups', 'Close everything'] }
}

/** The scrolling list below the search box. */
export const renderBody = (state: PanelState): string => {
  const notice = state.error
    ? `<div class="c-notice is-danger">${esc(state.error)}</div>`
    : state.scan?.notice
      ? `<div class="c-notice">${esc(state.scan.notice)}</div>`
      : ''
  if (state.loading) return `<div class="c-empty"><div class="c-empty_hint">Looking for builds…</div></div>`
  // A project without a build can be debugged too.
  if (state.tab === 'debug' && state.debug?.worktree) return (state.error ? notice : '') + debugView(state)
  // Without a workspace to scan, what runs in the others still shows.
  if (!state.scan || (state.scan.notice && (state.tab === 'all' || state.runner.sections.length === 0))) return notice
  const tree = { closed: state.sectionsClosed, hooksAt: state.hooksAt }
  if (state.tab === 'frequent') return notice + frequentView(state.runner, state.query, tree) + (state.query.trim() ? '' : timesView(state.times, state.timesOpen))
  if (state.tab === 'running') return notice + runningView(state.runner, tree)
  const hooks = new Map(state.runner.hooks.map(({ key, ...one }) => [key, one]))
  return notice + allView(state, { runs: new Map(state.runner.runs.map((run) => [run.key, run])), pins: new Set(state.runner.pins), asking: state.asking, hooks, hooksAt: state.hooksAt })
}
