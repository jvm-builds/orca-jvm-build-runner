// The HTML the views are made of. Every value from a build tool or from Orca goes through esc().
import { hooksText, type Hooks } from '../core/hooks'
import { afterFailed, durationOf, outcomeOf } from '../core/run-status'
import { countsText, hasTests } from '../core/test-results'
import { TOOLS } from '../core/tools'
import type { RunEntry, Tool } from '../core/types'
import { ICONS, type IconName } from './icons'

export const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch)

export const iconButton = (icon: IconName, action: string, label: string, data: string, extra = ''): string =>
  `<button class="c-row_btn ${extra}" data-action="${action}" ${data} title="${esc(label)}" aria-label="${esc(label)}">${ICONS[icon]}</button>`

/** A button that needs a second click. While it waits for that, it says so in words. */
export const askButton = (icon: IconName, action: string, label: string, data: string, asking: boolean, question: string): string =>
  asking
    ? `<button class="c-ask_btn" data-action="${action}" ${data} title="Click again: ${esc(label)}" aria-label="${esc(`${question} Click again: ${label}`)}">${question}</button>`
    : iconButton(icon, action, label, data)

/** Runs the build's tool for what its files do not say. */
export const listAllButton = (tool: Tool, buildId: string, text = `List all ${tool === 'gradle' ? 'tasks' : 'goals'}`): string =>
  `<button class="c-link_btn" data-action="tasks-refresh" data-build="${esc(buildId)}" title="Runs this build's ${TOOLS[tool].label}: only do it for code you trust.">${text}</button>`

/** Shows, next to a row's name, that it has run options: commands before or after it, or options of its app. */
export const hooksMark = (hooks: Hooks | undefined): string =>
  hooks ? `<span class="c-row_hooks" title="${esc(hooksText(hooks).join('\n'))}" aria-label="Has run options">${ICONS.hooks}</span>` : ''

/** Shows, next to a row's name, that an agent started its run. */
export const agentMark = (run: RunEntry | undefined): string =>
  run?.agent ? `<span class="c-row_agent" title="Started by an agent" aria-label="Started by an agent">${ICONS.agent}</span>` : ''

/** "Ask an agent to fix": on a Gradle or Maven run of the person that failed. Agents have the failures of theirs already. */
export const fixButton = (run: RunEntry | undefined, label: string, data: string): string =>
  run && !run.agent && run.tool !== 'shell' && !run.skipped && outcomeOf(run) === 'failure' ? iconButton('agent', 'fix', `Ask an agent to fix ${label}`, data, 'is-fix') : ''

/** Shows, next to a row's name, that its run was started in debug, and on which port the debugger listens. */
export const debugMark = (run: RunEntry | undefined): string =>
  run?.debug
    ? `<span class="c-row_debug" title="${esc(`Started in debug: its JVMs connect to the debugger on port ${run.debug}`)}" aria-label="In debug">${ICONS.bug}<span class="c-row_port">${run.debug}</span></span>`
    : ''

/** The button that opens the run options editor of a row, lit when it has some. */
export const hooksButton = (hooks: Hooks | undefined, name: string, data: string, extra = ''): string =>
  iconButton('hooks', 'hooks-edit', `Run options of ${name}…`, data, [extra, hooks ? 'is-set' : ''].filter(Boolean).join(' '))

/** Where main.ts puts the run options editor of a row. */
export const hooksSlot = (key: string, at: string | null): string => (key === at ? '<div data-hooks></div>' : '')

export const empty = (title: string, hint: string): string =>
  `<div class="c-empty"><div class="c-empty_title">${esc(title)}</div><div class="c-empty_hint">${esc(hint)}</div></div>`

/** What the tests of a finished run gave: "✓ 214 ✗ 2", in the colours of passed and failed runs. Skipped ones in its tooltip. */
export const testsMark = (run: RunEntry | undefined): string => {
  const tests = run?.finishedAt === undefined ? undefined : run.tests
  if (!hasTests(tests)) return ''
  const parts = [tests.passed > 0 || tests.failed === 0 ? `<span class="c-row_passed">✓ ${tests.passed}</span>` : '', tests.failed > 0 ? `<span class="c-row_failed">✗ ${tests.failed}</span>` : '']
  return `<span class="c-row_tests" title="${esc(`Tests: ${countsText(tests)}`)}">${parts.filter(Boolean).join(' ')}</span>`
}

/** How a finished run ended: "✓ 2m 13s", "✗ exit 1 · 2m 13s" or "stopped · 12s", then "· after ✗ exit 3" when its after command failed. */
export const endText = (run: RunEntry): string => {
  const outcome = outcomeOf(run)
  const after = afterFailed(run) ? ` · after ✗ exit ${run.afterCode}` : ''
  return `${outcome === 'success' ? '✓' : outcome === 'stopped' ? 'stopped ·' : `✗ exit ${run.exitCode} ·`} ${durationOf(run)}${after}`
}
