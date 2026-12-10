// Gradle's own list of every task of a build. Asking runs the build's code (its gradlew, its scripts),
// so it only happens when the person asks; the answer is kept in one file per build.
import { createHash } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { OrcaWorkerApi } from 'orca/worker'
import { parseTasksOutput, type GradleBuildDef, type ModuleTasks } from '../core/gradle'
import { fingerprint, runGradle } from '../core/gradle-runner'
import { ensureDir, sweep } from './cache-dir'

/** Gradle is stopped when listing tasks takes longer than this. */
const TIMEOUT_MS = 5 * 60 * 1000

/** Lists of builds (often worktrees) nobody asked about for this long are deleted. */
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000

/** What Gradle last listed for a build. `tasks` survives a later failed refresh. */
export type TaskList = { fingerprint: string; listedAt: number; tasks: ModuleTasks | null; error: string | null }

/** The file's content. `build` is checked when reading: the file name is only a hash of it. */
type Saved = TaskList & { version: 1; build: string }

export type TaskLists = ReturnType<typeof createTaskLists>

export const createTaskLists = (orca: OrcaWorkerApi, cache: string, changed: (buildId: string) => void) => {
  const dir = `${cache}/gradle`
  sweep(dir, MAX_AGE_MS)

  /** Read from disk once: a big build's list is close to a megabyte. */
  const lists = new Map<string, TaskList | null>()
  const listing = new Set<string>()

  const fileOf = (buildId: string): string => `${dir}/${createHash('sha256').update(buildId).digest('hex').slice(0, 32)}.json`

  const load = (buildId: string): TaskList | null => {
    try {
      const { version, build, ...list } = JSON.parse(readFileSync(fileOf(buildId), 'utf8')) as Saved
      return version === 1 && build === buildId ? list : null
    } catch {
      // Never listed, or unreadable: the person can ask again.
      return null
    }
  }

  const get = (buildId: string): TaskList | null => {
    if (!lists.has(buildId)) lists.set(buildId, load(buildId))
    return lists.get(buildId) ?? null
  }

  /** Written aside, then renamed: a crash never leaves half a file. */
  const save = (buildId: string, list: TaskList): void => {
    lists.set(buildId, list)
    ensureDir(dir)
    const file = fileOf(buildId)
    const saved: Saved = { version: 1, build: buildId, ...list }
    writeFileSync(`${file}.tmp`, JSON.stringify(saved))
    renameSync(`${file}.tmp`, file)
  }

  const ask = async (build: GradleBuildDef, command: string): Promise<void> => {
    const stamp = fingerprint(build.watchFiles)
    orca.log(`listing Gradle tasks in ${build.dir}: ${command}`)
    const result = await runGradle(command, build.dir, TIMEOUT_MS)
    const tasks = result.ok ? parseTasksOutput(result.stdout) : null
    if (tasks && Object.keys(tasks).length > 0) {
      orca.log(`listed Gradle tasks of ${build.name}`)
      return save(build.dir, { fingerprint: stamp, listedAt: Date.now(), tasks, error: null })
    }
    const error = result.ok ? 'Gradle listed no tasks.' : result.message
    orca.log(`listing Gradle tasks of ${build.name} failed: ${error}`)
    const previous = get(build.dir)
    save(build.dir, { fingerprint: previous?.fingerprint ?? stamp, listedAt: previous?.listedAt ?? Date.now(), tasks: previous?.tasks ?? null, error })
  }

  return {
    get,
    /** The list when it is in memory already: the builds the panel showed. */
    peek: (buildId: string): TaskList | null => lists.get(buildId) ?? null,
    isListing: (buildId: string): boolean => listing.has(buildId),
    /** Runs `command` in the build's folder in the background; `changed` is called when it is done. */
    request: (build: GradleBuildDef, command: string): void => {
      if (listing.has(build.dir)) return
      listing.add(build.dir)
      void ask(build, command)
        // Only saving can fail here; memory has the list.
        .catch((error) => orca.log(`saving Gradle tasks failed: ${String(error)}`))
        .finally(() => {
          listing.delete(build.dir)
          changed(build.dir)
        })
    }
  }
}
