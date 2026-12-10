// Pure render functions: state in, HTML string out. The All tab is here, the two others in sections-view.ts.
import { progressOf, shortLine } from '../core/command-line'
import { filterProjects } from '../core/filter'
import { outcomeOf } from '../core/run-status'
import { scriptKey } from '../core/runner-state'
import type { GradleBuildInfo, RunEntry, ScriptInfo, ScriptProject } from '../core/types'
import { askButton, empty, endText, esc, iconButton } from './html'
import { ICONS, PACKAGE_MANAGER_ICONS, type IconName } from './icons'
import { frequentView, runningView } from './sections-view'
import { timesView } from './times-view'
import { removalOf, type PanelState, type ViewTab } from './store'

/** A build with more modules than this starts collapsed. */
const OPEN_BUILD_MAX_MODULES = 10

/** The grey text of a row: the command for package.json scripts, the task group for Gradle tasks. */
const describe = (project: ScriptProject, script: ScriptInfo): string => {
  if (project.packageManager !== 'gradle') return script.command
  if (script.saved) return shortLine(script.saved.line)
  const where = script.modules === undefined ? '' : script.modules === 0 ? 'root project' : script.modules === 1 ? '1 module' : `${script.modules} modules`
  return [script.group, where].filter(Boolean).join(' · ')
}

const tooltip = (project: ScriptProject, script: ScriptInfo, progress: string | null): string => {
  const lines = [script.saved?.name ?? script.name, progress, script.description, script.command]
  if (project.gradle && !project.gradle.taskPrefix && !script.saved) lines.push('Runs in every module that has this task.')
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
      askButton('reload', 'restart', finished ? `Run ${label} again` : `Restart ${label}`, data, asking === key) +
      (finished ? '' : iconButton('stop', 'stop', `Stop ${label}`, data))
    : askButton('play', 'run', `Run ${label}`, data, asking === key)
  const pinButton = iconButton('star', 'pin', pinned ? `Unpin ${label}` : `Pin ${label}`, `${data} data-pinned="${pinned}"`, pinned ? 'is-pinned' : '')
  // Not while it runs: a narrow sidebar has no room for six buttons.
  const ofCommand = saved && (!run || finished)
    ? iconButton('edit', 'command-edit', `Edit ${name}`, `data-id="${esc(saved.id)}"`) +
      askButton('trash', 'command-remove', `Delete ${name}`, `data-id="${esc(saved.id)}"`, asking === removalOf(saved.id), 'Delete?')
    : ''
  const progress = run && outcome !== 'success' ? progressOf(run) : null
  const waiting = asking === key || (saved && asking === removalOf(saved.id)) ? ' is-asking' : ''
  const state = !run ? '' : ` is-running${outcome ? { success: ' is-done', failure: ' is-failed', stopped: ' is-stopped' }[outcome] : ''}`
  const icon = !run ? ICONS.play : outcome ? ICONS[({ success: 'check', failure: 'cross', stopped: 'stop' } as const)[outcome]] : ICONS.pause
  return `
    <div class="c-row${state}${waiting}${pinned ? ' is-pinned' : ''}" role="button" tabindex="0" data-action="activate" ${data}
      title="${esc(tooltip(project, script, progress))}">
      <span class="c-row_icon">${icon}</span>
      <span class="c-row_name">${esc(name)}</span>
      <span class="c-row_desc">${esc(progress ?? describe(project, script))}</span>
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

const jsGroup = (state: PanelState, project: ScriptProject, marks: Marks): string => {
  const open = isOpen(state, project.path, true)
  return `
    <section class="c-group${open ? ' is-open' : ''}">
      <button class="c-group_head" data-action="toggle" data-project="${esc(project.path)}" aria-expanded="${open}" title="${esc(project.path)}">
        <span class="c-group_chev">${ICONS.chevron}</span>
        <span class="c-group_icon">${PACKAGE_MANAGER_ICONS[project.packageManager]}</span>
        <span class="c-group_name">${esc(project.name)}</span>
        <span class="c-group_desc">${esc(project.relPath === '.' ? project.packageManager : `${project.packageManager} · ${project.relPath}`)}</span>
        <span class="c-group_count">${project.scripts.length}</span>
      </button>
      <div class="c-group_body">${open ? rows(project, marks) : ''}</div>
    </section>`
}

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
        <span class="c-group_icon">${PACKAGE_MANAGER_ICONS.gradle}</span>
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

const allView = (state: PanelState, marks: Marks): string => {
  const scan = state.scan
  const searching = state.query.trim() !== ''
  // Modules carry only the tasks the worker sent (open ones, search matches, pinned and used ones).
  const projects = filterProjects(scan?.projects ?? [], state.query).filter((p) => !searching || !p.gradle?.taskPrefix || p.scripts.length > 0)
  const items: { relPath: string; html: string }[] = projects
    .filter((project) => !project.gradle)
    .map((project) => ({ relPath: project.relPath, html: jsGroup(state, project, marks) }))
  for (const build of scan?.builds ?? []) {
    const nodes = projects.filter((project) => project.gradle?.buildId === build.id)
    const wide = nodes.find((node) => node.gradle?.taskPrefix === '')
    if (searching && nodes.length === 0) continue
    // Keep the build header while searching even when only modules match.
    const all = scan?.projects.find((project) => project.gradle?.buildId === build.id && project.gradle.taskPrefix === '')
    const head = wide ?? (all ? { ...all, scripts: [] } : undefined)
    if (!head) continue
    items.push({ relPath: build.relPath, html: gradleBuild(state, build, [head, ...nodes.filter((node) => node !== wide)], marks, searching) })
  }
  if (scan?.truncated) {
    items.push({ relPath: '￿', html: `<div class="c-build_status">Too many matches: some module tasks are not shown. Refine the search or open a module.</div>` })
  }
  if (items.length === 0) {
    return state.query
      ? empty('No matching scripts', 'Try another name, command or task group.')
      : empty('No scripts found', 'No package.json with scripts and no Gradle build in this workspace.')
  }
  const rank = (relPath: string): number => (relPath === '.' ? 0 : 1)
  return items
    .sort((a, b) => rank(a.relPath) - rank(b.relPath) || a.relPath.localeCompare(b.relPath))
    .map((item) => item.html)
    .join('')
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
  if (state.loading) return `<div class="c-empty"><div class="c-empty_hint">Scanning scripts…</div></div>`
  // Without a workspace to scan, what runs in the others still shows.
  if (!state.scan || (state.scan.notice && (state.tab === 'all' || state.runner.sections.length === 0))) return notice
  if (state.tab === 'frequent') return notice + frequentView(state.runner, state.query, state.asking) + (state.query.trim() ? '' : timesView(state.times, state.timesOpen))
  if (state.tab === 'running') return notice + runningView(state.runner, state.asking)
  return notice + allView(state, { runs: new Map(state.runner.runs.map((run) => [run.key, run])), pins: new Set(state.runner.pins), asking: state.asking })
}
