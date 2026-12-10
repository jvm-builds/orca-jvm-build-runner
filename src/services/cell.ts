// One value of orca.storage, held in memory. The worker is its only writer, so memory is the truth:
// changes apply at once and in order, and two overlapping requests can never undo each other's.
import type { OrcaWorkerApi } from 'orca/worker'

export type Cell<T> = {
  get: () => Promise<T>
  /** Applies `change` to the newest value, then saves it. Rejects when saving fails; memory keeps the change. */
  update: (change: (value: T) => T) => Promise<T>
  /** Resolves once every change is saved (or failed to). */
  flush: () => Promise<void>
}

/** `parse` turns whatever storage holds (null, an older version's shape) into a valid value. */
export const createCell = <T>(orca: OrcaWorkerApi, key: string, parse: (raw: unknown) => T): Cell<T> => {
  let value: T
  let saved: T
  let loading: Promise<void> | undefined
  let saving: Promise<void> = Promise.resolve()

  const load = (): Promise<void> =>
    (loading ??= orca.storage.get(key).then(
      (raw) => {
        value = saved = parse(raw)
      },
      (error) => {
        loading = undefined
        throw error
      }
    ))

  return {
    get: async () => {
      await load()
      return value
    },
    update: async (change) => {
      await load()
      value = change(value)
      saving = saving
        .catch(() => undefined)
        .then(async () => {
          // Nothing changed, or an earlier save already took this change along.
          if (saved === value) return
          const next = value
          await orca.storage.set(key, next as never)
          saved = next
        })
      await saving
      return value
    },
    flush: () => saving.catch(() => undefined)
  }
}
