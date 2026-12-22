// The output of agents' runs whose terminal the plugin closed, kept in memory for task_output and the run's answer.
// It can hold secrets: never saved or logged, and gone after 30 minutes, at the next run of the same task, or when
// the worker stops.
import type { RunEntry } from '../core/types'

/** As much as Orca reads from a terminal. */
export const KEPT_LINES = 2000

const KEEP_MS = 30 * 60_000

export type KeptOutput = ReturnType<typeof createKeptOutput>

export const createKeptOutput = (now: () => number = Date.now) => {
  const kept = new Map<string, { key: string; lines: readonly string[]; at: number }>()
  const prune = (): void => {
    for (const [id, one] of kept) if (now() - one.at > KEEP_MS) kept.delete(id)
  }
  return {
    keep: (run: Pick<RunEntry, 'id' | 'key'>, lines: readonly string[]): void => {
      prune()
      for (const [id, one] of kept) if (one.key === run.key) kept.delete(id)
      kept.set(run.id, { key: run.key, lines, at: now() })
    },
    get: (id: string): readonly string[] | undefined => {
      prune()
      return kept.get(id)?.lines
    },
    delete: (id: string): void => {
      kept.delete(id)
    }
  }
}
