// Pure render functions: state in, HTML string out. The All tab is here, the two others in sections-view.ts.
import { progressOf, shortLine } from '../core/command-line'
import { filterProjects } from '../core/filter'
import { outcomeOf } from '../core/run-status'
import { scriptKey } from '../core/runner-state'
import type { GradleBuildInfo, RunEntry, ScriptInfo, ScriptProject } from '../core/types'
import { askButton, empty, endText, esc, iconButton } from './html'
import { ICONS, TOOL_ICONS, type IconName } from './icons'
import { frequentView, runningView } from './sections-view'
import { timesView } from './times-view'
import type { PanelState, ViewTab } from './store'

/** A build with more modules than this starts collapsed. */
const OPEN_BUILD_MAX_MODULES = 10

/** The grey text of a row: the steps of a saved command, else the task's group and how many modules have it. */
const describe = (script: ScriptInfo): string => {
  if (script.saved) return shortLine(script.saved.line)
  const where = script.modules === undefined ? '' : script.modules === 0 ? 'root project' : script.modules === 1 ? '1 module' : `${script.modules} modules`
  return [script.group, where].filter(Boolean).join(' · ')
}

const tooltip = (project: ScriptProject, script: ScriptInfo, progress: string | null): string => {
  const lines = [script.saved?.name ?? script.name, progress, script.description, script.command]
  if (!project.gradle.taskPrefix && !script.saved) lines.push('Runs in every module that has this task.')
  return lines.filter(Boolean).join('\n')
}

type RowOptions = { project: ScriptProject; script: ScriptInfo; run?: RunEntry; pinned: boolean; asking: string | null }

const scriptRow = ({ project, script, run, pinned, asking }: RowOptions): string => {
  const { saved } = script
  const key = scriptKey(project.path, script.name)
  const data = `data-key="${esc(key)}" data-project="${esc(project.path)}" data-script="${esc(script.name)}"`
  const name = saved?.name ?? script.name
  const label = `${name} (${project.name})`
  const outcome = run ? outcomeOf(run) : null
  const finished = outcome !== null
  const runControls = run
    ? iconButton('terminal', 'focus', `Focus terminal: ${label}`, data) +
      iconButton('reload', 'restart', finished ? `Run ${label} again` : `Restart ${label}`, data) +
      (finished ? '' : iconButton('stop', 'stop', `Stop ${label}`, data))
    : iconButton('play', 'run', `Run ${label}`, data)
  const pinButton = iconButton('star', 'pin', pinned ? `Unpin ${label}` : `Pin ${label}`, `${data} data-pinned="${pinned}"`, pinned ? 'is-pinned' : '')
  const deleting = saved !== undefined && asking === saved.id
  // Not while it runs: a narrow sidebar has no room for six buttons.
  const ofCommand = saved && (!run || finished)
    ? iconButton('edit', 'command-edit', `Edit ${name}`, `data-id="${esc(saved.id)}"`) +
      askButton('trash', 'command-remove', `Delete ${name}`, `data-id="${esc(saved.id)}"`, deleting, 'Delete?')
    : ''
  const progress = run && outcome !== 'success' ? progressOf(run) : null
  const state = !run ? '' : ` is-running${outcome ? { success: ' is-done', failure: ' is-failed', stopped: ' is-stopped' }[outcome] : ''}`
  const icon = !run ? ICONS.play : outcome ? ICONS[({ success: 'check', failure: 'cross', stopped: 'stop' } as const)[outcome]] : ICONS.pause
  return `
    <div class="c-row${state}${deleting ? ' is-asking' : ''}${pinned ? ' is-pinned' : ''}" role="button" tabindex="0" data-action="activate" ${data}
      title="${esc(tooltip(project, script, progress))}">
      <span class="c-row_icon">${icon}</span>
      <span class="c-row_name">${esc(name)}</span>
      <span class="c-row_desc">${esc(progress ?? describe(script))}</span>
      ${run && finished ? `<span class="c-row_meta">${esc(endText(run))}</span>` : ''}
      <span class="c-row_actions">${runControls}${ofCommand}${pinButton}</span>
    </div>`
}

export { filterProjects }

type Marks = { runs: Map<string, RunEntry>; pins: Set<string>; asking: string | null }

const rows = (project: ScriptProject, marks: Marks, scripts = project.scripts): string =>
  scripts
    .map((script) => {
      const key = scriptKey(project.path, script.name)
      return scriptRow({ project, script, run: marks.runs.get(key), pinned: marks.pins.has(key), asking: marks.asking })
    })
    .join('')

/** Open unless the person flipped it; `defaultOpen` false for Gradle modules and big builds. */
const isOpen = (state: PanelState, id: string, defaultOpen: boolean): boolean =>
  state.query.trim() !== '' || defaultOpen !== state.collapsed.includes(id)

const headButton = (icon: IconName, action: string, label: string, data: string): string =>
  `<button class="c-row_btn" data-action="${action}" ${data} title="${esc(label)}" aria-label="${esc(label)}">${ICONS[icon]}</button>`

/** Where main.ts puts the command editor when it is open under this node. */
const editorSlot = (state: PanelState, project: ScriptProject): string => (state.editorAt === project.path ? '<div data-editor></div>' : '')

const BUILD_STATUS: Record<GradleBuildInfo['tasks'], string> = {
  files: 'tasks from build files',
  loading: 'loading tasks…',
  gradle: '',
  error: 'task listing failed'
}

const buildStatus = (build: GradleBuildInfo): string => {
  if (build.tasks === 'loading') {
    return `<div class="c-build_status">Asking Gradle for every task… The tasks below come from the build files until it answers.</div>`
  }
  if (build.error) {
    return `<div class="c-build_status is-danger"><strong>Gradle could not list the tasks.</strong> ${build.listedAt ? 'Showing the last list.' : 'Showing tasks from the build files.'}<pre>${esc(build.error)}</pre></div>`
  }
  if (build.tasks === 'files') {
    return `<div class="c-build_status">Basic tasks, read from the build files. <button class="c-link_btn" data-action="gradle-refresh" data-build="${esc(build.id)}" title="Runs this build's Gradle: only do it for code you trust.">List all tasks</button></div>`
  }
  if (build.stale) return `<div class="c-build_status">The build files changed: tasks may be out of date. Click ↻ to ask Gradle again.</div>`
  return ''
}

const gradleBuild = (state: PanelState, build: GradleBuildInfo, nodes: ScriptProject[], marks: Marks, searching: boolean): string => {
  const [wide, ...modules] = nodes
  if (!wide) return ''
  const open = isOpen(state, wide.path, build.moduleCount <= OPEN_BUILD_MAX_MODULES)
  const status = [build.relPath === '.' ? '' : build.relPath, build.wrapperDir ? '' : 'no wrapper', build.stale ? 'out of date' : BUILD_STATUS[build.tasks]]
    .filter(Boolean)
    .join(' · ')
  const buildData = `data-build="${esc(build.id)}"`
  const moduleHtml = modules
    .map((module) => {
      const moduleOpen = isOpen(state, module.path, false)
      return `
        <section class="c-group c-module${moduleOpen ? ' is-open' : ''}">
          <div class="c-group_head" role="button" tabindex="0" data-action="toggle" data-project="${esc(module.path)}" aria-expanded="${moduleOpen}" title="${esc(module.relPath)}">
            <span class="c-group_chev">${ICONS.chevron}</span>
            <span class="c-group_name">${esc(module.name)}</span>
            <span class="c-group_desc">${esc(module.relPath)}</span>
            <span class="c-group_actions">${headButton('terminal', 'editor-new', `New command with tasks of ${module.name}…`, `data-project="${esc(module.path)}" data-module="${esc(module.name.slice(1))}" ${buildData}`)}</span>
            <span class="c-group_count">${searching ? module.scripts.length : (module.taskCount ?? module.scripts.length)}</span>
          </div>
          ${editorSlot(state, module)}
          <div class="c-group_body">${moduleOpen ? rows(module, marks) : ''}</div>
        </section>`
    })
    .join('')
  const count = searching ? `${modules.length}/${build.moduleCount}` : String(build.moduleCount)
  const saved = wide.scripts.filter((script) => script.saved)
  const tasks = wide.scripts.filter((script) => !script.saved)
  return `
    <section class="c-group c-build${open ? ' is-open' : ''}">
      <div class="c-group_head" role="button" tabindex="0" data-action="toggle" data-project="${esc(wide.path)}" aria-expanded="${open}" title="${esc(build.id)}">
        <span class="c-group_chev">${ICONS.chevron}</span>
        <span class="c-group_icon">${TOOL_ICONS.gradle}</span>
        <span class="c-group_name">${esc(build.name)}</span>
        <span class="c-group_desc">${esc(status || 'gradle')}</span>
        <span class="c-group_actions">
          ${build.tasks === 'loading' || build.tasks === 'files' ? '' : headButton('refresh', 'gradle-refresh', 'Ask Gradle for every task again', buildData)}
        </span>
        <button class="c-new_btn" data-action="editor-new" data-project="${esc(wide.path)}" ${buildData} title="${esc(`Save a command for ${build.name}, or run one once`)}"><span class="c-new_icon">${ICONS.plus}</span>New command</button>
        <span class="c-group_count" title="${esc(`${build.moduleCount} modules`)}">${count}</span>
      </div>
      ${editorSlot(state, wide)}
      ${saved.length > 0 ? `<div class="c-group_body c-mine"><div class="c-mine_head">My commands</div>${rows(wide, marks, saved)}</div>` : ''}
      <div class="c-group_body">${open ? buildStatus(build) + rows(wide, marks, tasks) + moduleHtml : ''}</div>
    </section>`
}

const isWide = (project: ScriptProject): boolean => project.gradle.taskPrefix === ''

const allView = (state: PanelState, marks: Marks): string => {
  const { projects = [], builds = [], truncated } = state.scan ?? {}
  const searching = state.query.trim() !== ''
  // Modules carry only the tasks the worker sent: those of open ones, and what the search matches.
  const found = filterProjects(projects, state.query)
  const html = builds.map((build) => {
    const nodes = found.filter((project) => project.gradle.buildId === build.id)
    if (nodes.length === 0) return ''
    // The build keeps its header while searching, even when only modules match.
    const all = projects.find((project) => project.gradle.buildId === build.id && isWide(project))
    const head = nodes.find(isWide) ?? (all && { ...all, scripts: [] })
    return head ? gradleBuild(state, build, [head, ...nodes.filter((node) => !isWide(node))], marks, searching) : ''
  })
  if (truncated) html.push('<div class="c-build_status">Too many matches: some module tasks are not shown. Refine the search or open a module.</div>')
  if (html.some(Boolean)) return html.join('')
  return searching
    ? empty('No matching tasks', 'Try another name, command or task group.')
    : empty('No Gradle build found', 'There is no settings.gradle or build.gradle here, as deep as the setting "Folder scan depth" looks.')
}

export const renderTabs = (state: PanelState): string => {
  // The badge counts what still runs; finished runs stay listed until their terminal is closed.
  const count = state.runner.runs.filter((run) => run.finishedAt === undefined).length
  const tabs: [ViewTab, string, IconName][] = [['all', 'All', 'listTree'], ['frequent', 'Frequent', 'star'], ['running', 'Running', 'playCircle']]
  return tabs
    .map(([id, label, icon]) => {
      const badge = id === 'running' && count > 0 ? `<span class="c-tabs_count">${count}</span>` : ''
      return `<button class="c-tabs_btn${state.tab === id ? ' is-active' : ''}" role="tab" aria-selected="${state.tab === id}" data-action="tab" data-tab="${id}"><span class="c-tabs_icon">${ICONS[icon]}</span>${label}${badge}</button>`
    })
    .join('')
}

/** The scrolling list below the search box. */
export const renderBody = (state: PanelState): string => {
  const notice = state.error
    ? `<div class="c-notice is-danger">${esc(state.error)}</div>`
    : state.scan?.notice
      ? `<div class="c-notice">${esc(state.scan.notice)}</div>`
      : ''
  if (state.loading) return `<div class="c-empty"><div class="c-empty_hint">Looking for builds…</div></div>`
  // Without a workspace to scan, what runs in the others still shows.
  if (!state.scan || (state.scan.notice && (state.tab === 'all' || state.runner.sections.length === 0))) return notice
  if (state.tab === 'frequent') return notice + frequentView(state.runner, state.query) + (state.query.trim() ? '' : timesView(state.times, state.timesOpen))
  if (state.tab === 'running') return notice + runningView(state.runner)
  return notice + allView(state, { runs: new Map(state.runner.runs.map((run) => [run.key, run])), pins: new Set(state.runner.pins), asking: state.asking })
}
