// Pure helpers for script keys, run counts and pins. Counts and pins are kept under shared keys (worktrees.ts).
import type { UsageEntry } from './types'
import { shareKey, type Worktree } from './worktrees'

export const scriptKey = (projectPath: string, script: string): string => `${projectPath}::${script}`

/** The node and the script of a key; a script name may hold "::" itself, a folder does not. */
export const splitKey = (key: string): { projectPath: string; script: string } => {
  const at = key.indexOf('::')
  return at < 0 ? { projectPath: key, script: '' } : { projectPath: key.slice(0, at), script: key.slice(at + 2) }
}

/** Adds one run to the usage list (new entry or count + 1). */
export const recordUsage = (usage: readonly UsageEntry[], key: string, now: number): UsageEntry[] => {
  const count = usage.find((entry) => entry.key === key)?.count ?? 0
  return [...usage.filter((entry) => entry.key !== key), { key, count: count + 1, lastRunAt: now }]
}

export const togglePin = (pins: readonly string[], key: string, pinned: boolean): string[] => {
  const rest = pins.filter((pin) => pin !== key)
  return pinned ? [...rest, key] : rest
}

/** Pins under shared keys: a script pinned in several worktrees, as versions before 0.6 kept it, is one pin. */
export const sharePins = (pins: string[], worktrees: readonly Worktree[]): string[] => {
  const shared = pins.map((key) => shareKey(key, worktrees))
  return shared.every((key, i) => key === pins[i]) ? pins : [...new Set(shared)]
}

/** Run counts under shared keys; those of one script in several worktrees add up. */
export const shareUsage = (usage: UsageEntry[], worktrees: readonly Worktree[]): UsageEntry[] => {
  const keys = usage.map((entry) => shareKey(entry.key, worktrees))
  if (keys.every((key, i) => key === usage[i].key)) return usage
  const merged = new Map<string, UsageEntry>()
  usage.forEach(({ count, lastRunAt }, i) => {
    const same = merged.get(keys[i])
    merged.set(keys[i], { key: keys[i], count: count + (same?.count ?? 0), lastRunAt: Math.max(lastRunAt, same?.lastRunAt ?? 0) })
  })
  return [...merged.values()]
}

/** Most run first, then most recent. */
export const byUse = (a: UsageEntry, b: UsageEntry): number => b.count - a.count || b.lastRunAt - a.lastRunAt
