// The line under the Frequent tab that says how long builds took, and its details.
import { formatSpent, type BuildTimes, type Spent } from '../core/build-times'
import { esc } from './html'
import { ICONS } from './icons'

const both = ({ you, claude }: Spent): string =>
  [...(you > 0 ? [`you ${formatSpent(you)}`] : []), ...(claude > 0 ? [`Claude ${formatSpent(claude)}`] : [])].join(' · ')

/** `times` is null while the setting is off. */
export const timesView = (times: BuildTimes | null, open: boolean): string => {
  if (!times) return ''
  if (times.worktrees.length === 0) return `<div class="c-times"><div class="c-times_none">Builds: none in ${times.days} days</div></div>`
  const about = `Gradle builds of this project that were not cancelled, wherever they were started.\nIn ${times.days} days: ${both(times.total)}. Builds side by side count once.`
  const rows = times.worktrees.map(
    (row) => `
      <div class="c-times_row">
        <span class="c-times_name" title="${esc(row.name)}">${esc(row.name)}</span>
        ${row.gone ? '<span class="c-times_hint">deleted</span>' : ''}
        <span class="c-times_spent">${esc(both(row))}</span>
      </div>`
  )
  return `
    <div class="c-times${open ? ' is-open' : ''}">
      <button class="c-times_head" data-action="times" aria-expanded="${open}" title="${esc(about)}">
        <span class="c-times_chev">${ICONS.chevron}</span>
        <span>Builds: you <b>${esc(formatSpent(times.today.you))}</b> today · <b>${esc(formatSpent(times.total.you))}</b> in ${times.days} days</span>
      </button>
      ${open ? rows.join('') : ''}
    </div>`
}
