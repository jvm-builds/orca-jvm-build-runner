// The Gradle builds whose tasks the person does not want loaded by themselves, kept once per project for all of its
// worktrees (see core/worktrees.ts).
import type { OrcaWorkerApi } from 'orca/worker'
import { shareKey, type Worktree } from '../core/worktrees'
import { createCell } from './cell'

const asIds = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((one) => typeof one === 'string') : [])

/** Whether a build, by its id in any worktree, only loads when asked. */
export type IsManual = (buildId: string) => boolean

export const createManualBuilds = (orca: OrcaWorkerApi, worktrees: () => Promise<Worktree[]>) => {
  const cell = createCell<string[]>(orca, 'manualBuilds', asIds)
  return {
    read: async (): Promise<IsManual> => {
      const [list, all] = await Promise.all([cell.get(), worktrees()])
      // One saved while Orca did not list the worktree has the key of its folder.
      const shared = new Set(list.map((key) => shareKey(key, all)))
      return (buildId) => shared.has(shareKey(buildId, all))
    },
    set: async (buildId: string, manual: boolean): Promise<void> => {
      const all = await worktrees()
      const build = shareKey(buildId, all)
      await cell.update((list) => {
        const others = list.filter((key) => shareKey(key, all) !== build)
        return manual ? [...others, build] : others
      })
    },
    flush: cell.flush
  }
}
