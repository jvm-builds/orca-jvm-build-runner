// The HTML the views are made of. Every value from a build tool or from Orca goes through esc().
import { durationOf, outcomeOf } from '../core/run-status'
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

export const empty = (title: string, hint: string): string =>
  `<div class="c-empty"><div class="c-empty_title">${esc(title)}</div><div class="c-empty_hint">${esc(hint)}</div></div>`

/** How a finished run ended: "✓ 2m 13s", "✗ exit 1 · 2m 13s" or "stopped · 12s". */
export const endText = (run: RunEntry): string => {
  const outcome = outcomeOf(run)
  return `${outcome === 'success' ? '✓' : outcome === 'stopped' ? 'stopped ·' : `✗ exit ${run.exitCode} ·`} ${durationOf(run)}`
}
