// The HTML both views are made of. Every value from package.json, Gradle and Orca goes through esc().
import { durationOf, outcomeOf } from '../core/run-status'
import type { RunEntry } from '../core/types'
import { ICONS, type IconName } from './icons'

export const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch)

export const iconButton = (icon: IconName, action: string, label: string, data: string, extra = ''): string =>
  `<button class="c-row_btn ${extra}" data-action="${action}" ${data} title="${esc(label)}" aria-label="${esc(label)}">${ICONS[icon]}</button>`

/** A button that starts something. While a second click is waited for, it says so in words. */
export const askButton = (icon: IconName, action: string, label: string, data: string, asking: boolean, question = 'Run?'): string =>
  asking
    ? `<button class="c-ask_btn" data-action="${action}" ${data} title="Click again: ${esc(label)}" aria-label="${esc(`${question} Click again: ${label}`)}">${question}</button>`
    : iconButton(icon, action, label, data)

export const empty = (title: string, hint: string): string =>
  `<div class="c-empty"><div class="c-empty_title">${esc(title)}</div><div class="c-empty_hint">${esc(hint)}</div></div>`

/** How a finished run ended: "✓ 2m 13s", "✗ exit 1 · 2m 13s" or "stopped · 12s". */
export const endText = (run: RunEntry): string => {
  const outcome = outcomeOf(run)
  return `${outcome === 'success' ? '✓' : outcome === 'stopped' ? 'stopped ·' : `✗ exit ${run.exitCode} ·`} ${durationOf(run)}`
}
