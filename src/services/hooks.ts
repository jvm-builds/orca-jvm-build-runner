// The commands that run before and after a task, kept once per project for all of its worktrees, as pins are.
// They only come from the panel: nothing in a repository can add one.
import type { OrcaWorkerApi } from 'orca/worker'
import { cleanHooks, MAX_HOOK, type HookEntry, type Hooks } from '../core/hooks'
import { cleanOptions } from '../core/run-options'
import { expandKey, shareKey, type Worktree } from '../core/worktrees'
import { createCell } from './cell'

/** Options as a terminal takes them, or none of them. */
const fineOptions = ({ env, profiles, jvm, args }: HookEntry): boolean => {
  const texts = [profiles, jvm, args]
  if (!texts.every((one) => one === undefined || typeof one === 'string')) return false
  if (env !== undefined && !(Array.isArray(env) && env.every((one) => typeof one?.name === 'string' && typeof one.value === 'string'))) return false
  try {
    cleanOptions({ env, profiles, jvm, args })
    return true
  } catch {
    return false
  }
}

const asEntries = (raw: unknown): HookEntry[] =>
  Array.isArray(raw)
    ? (raw as HookEntry[]).filter(
        (one) =>
          typeof one?.key === 'string' &&
          typeof one.before === 'string' &&
          typeof one.after === 'string' &&
          typeof one.always === 'boolean' &&
          (one.keepsRunning === undefined || typeof one.keepsRunning === 'boolean') &&
          one.before.length <= MAX_HOOK &&
          one.after.length <= MAX_HOOK &&
          !/[\r\n]/.test(one.before + one.after) &&
          fineOptions(one)
      )
    : []

/** Entries under shared keys; for one task saved in several worktrees, the last one counts. */
const shareAll = (list: readonly HookEntry[], worktrees: readonly Worktree[]): HookEntry[] => {
  const shared = new Map<string, HookEntry>()
  for (const one of list) {
    const key = shareKey(one.key, worktrees)
    shared.delete(key)
    shared.set(key, { ...one, key })
  }
  return [...shared.values()]
}

export type HookStore = ReturnType<typeof createHooks>

export const createHooks = (orca: OrcaWorkerApi, worktrees: () => Promise<Worktree[]>) => {
  const cell = createCell<HookEntry[]>(orca, 'hooks', asEntries)

  const change = async (edit: (list: HookEntry[], shared: (key: string) => string) => HookEntry[]): Promise<HookEntry[]> => {
    const all = await worktrees()
    return cell.update((list) => edit(shareAll(list, all), (key) => shareKey(key, all)))
  }

  return {
    /** Every entry, once for each worktree of its project: under the keys the panel's rows have. */
    list: async (): Promise<HookEntry[]> => {
      const [list, all] = await Promise.all([cell.get(), worktrees()])
      return shareAll(list, all).flatMap((one) => expandKey(one.key, all).map((key) => ({ ...one, key })))
    },
    /** The hooks of a task, by its key in any worktree. */
    find: async (key: string): Promise<Hooks | undefined> => {
      const [list, all] = await Promise.all([cell.get(), worktrees()])
      const found = shareAll(list, all).find((one) => one.key === shareKey(key, all))
      if (!found) return undefined
      const { key: _key, ...hooks } = found
      return hooks
    },
    /** Saves them; both commands empty forgets them. Throws on what cannot be typed into a terminal. */
    set: async (key: string, hooks: Hooks): Promise<void> => {
      const clean = cleanHooks(hooks)
      await change((list, shared) => [...list.filter((one) => one.key !== shared(key)), ...(clean ? [{ key: shared(key), ...clean }] : [])])
    },
    forget: async (key: string): Promise<void> => {
      await change((list, shared) => list.filter((one) => one.key !== shared(key)))
    },
    flush: cell.flush
  }
}
