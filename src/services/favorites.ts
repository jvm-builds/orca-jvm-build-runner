// Pins and run counts, kept once per project for all of its worktrees (see core/worktrees.ts).
import type { OrcaWorkerApi } from 'orca/worker'
import { recordUsage, sharePins, shareUsage, togglePin } from '../core/runner-state'
import type { UsageEntry } from '../core/types'
import { shareKey, type Worktree } from '../core/worktrees'
import { createCell } from './cell'

const asList = <T>(raw: unknown): T[] => (Array.isArray(raw) ? raw : [])

export type Favorites = ReturnType<typeof createFavorites>

/**
 * Every change first brings what is stored under shared keys. That is how pins and counts of older
 * versions, or of a worktree Orca did not list at the time, join those of their project.
 */
export const createFavorites = (orca: OrcaWorkerApi, worktrees: () => Promise<Worktree[]>) => {
  const pins = createCell<string[]>(orca, 'pins', asList)
  const usage = createCell<UsageEntry[]>(orca, 'usage', asList)

  const changePins = async (change: (list: string[], shared: (key: string) => string) => string[]): Promise<string[]> => {
    const all = await worktrees()
    return pins.update((list) => change(sharePins(list, all), (key) => shareKey(key, all)))
  }
  const changeUsage = async (change: (list: UsageEntry[], shared: (key: string) => string) => UsageEntry[]): Promise<UsageEntry[]> => {
    const all = await worktrees()
    return usage.update((list) => change(shareUsage(list, all), (key) => shareKey(key, all)))
  }

  return {
    /** Both under shared keys. */
    read: async (): Promise<{ pins: string[]; usage: UsageEntry[] }> => {
      // Memory is right even when saving fails.
      const [pinned, used] = await Promise.all([changePins((list) => list).catch(pins.get), changeUsage((list) => list).catch(usage.get)])
      return { pins: pinned, usage: used }
    },
    /** These take the key of a script in any worktree. */
    pin: (key: string, pinned: boolean) => changePins((list, shared) => togglePin(list, shared(key), pinned)),
    count: (key: string, now: number) => changeUsage((list, shared) => recordUsage(list, shared(key), now)),
    forget: async (key: string): Promise<void> => {
      await changePins((list, shared) => togglePin(list, shared(key), false))
      await changeUsage((list, shared) => list.filter((entry) => entry.key !== shared(key)))
    },
    clearCounts: () => changeUsage(() => []),
    flush: () => Promise.all([pins.flush(), usage.flush()])
  }
}
