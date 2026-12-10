// What only running a build tool tells. Gradle lists every task of a build; the answer is kept in one file per build.
// Maven has no such list: it downloads the plugins that are missing, whose goals are then in their files. Either way
// the build's own code runs (its wrapper, its scripts), so this only happens when the person asks.
import { createHash } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { OrcaWorkerApi } from 'orca/worker'
import type { BuildDef, ModuleTasks } from '../core/build'
import { parseTasksOutput } from '../core/gradle'
import { fingerprint, runTool } from '../core/tool-run'
import { TOOLS } from '../core/tools'
import type { ShellSyntax } from '../core/types'
import { ensureDir, sweep } from './cache-dir'
import { noJavaHint, toolEnv, type ToolEnv } from './tool-env'

/** The tool is stopped when it takes longer than this. */
const TIMEOUT_MS = 5 * 60 * 1000

/** Lists of builds (often worktrees) nobody asked about for this long are deleted. */
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000

/**
 * How asking about a build ended. `tasks`, which only Gradle gives, survives a later failure. `fingerprint` is what the
 * answer is about: Gradle's build files as they were, or the plugins Maven had not downloaded. `error` is never saved:
 * its cause may be gone when Orca, or a new version of the plugin, starts.
 */
export type TaskList = { fingerprint: string; listedAt: number; tasks: ModuleTasks | null; error: string | null }

/** The file's content. `build` is checked when reading: the file name is only a hash of it. */
type Saved = TaskList & { version: 1; build: string }

export type TaskLists = ReturnType<typeof createTaskLists>

export const createTaskLists = (orca: OrcaWorkerApi, cache: string, changed: (buildId: string) => void) => {
  const dir = `${cache}/tasks`
  sweep(dir, MAX_AGE_MS)

  /** Read from disk once: a big build's list is close to a megabyte. */
  const lists = new Map<string, TaskList | null>()
  const listing = new Set<string>()

  const fileOf = (buildId: string): string => `${dir}/${createHash('sha256').update(buildId).digest('hex').slice(0, 32)}.json`

  const load = (buildId: string): TaskList | null => {
    try {
      const { version, build, ...list } = JSON.parse(readFileSync(fileOf(buildId), 'utf8')) as Saved
      // Before 0.2.2 errors were saved too. Without tasks, nothing is left of such an answer.
      if (version !== 1 || build !== buildId || (list.error && !list.tasks)) return null
      return { ...list, error: null }
    } catch {
      // Never asked, or unreadable: the person can ask again.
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

  /** What the person's shells answered. Asking takes seconds, and what their files start can stay: once is enough. */
  const envs = new Map<ShellSyntax, Promise<ToolEnv>>()
  const envOf = (shell: ShellSyntax): Promise<ToolEnv> => {
    const env = envs.get(shell) ?? toolEnv(shell, (message) => orca.log(message))
    envs.set(shell, env)
    return env
  }

  const ask = async (build: BuildDef, command: string, shell: ShellSyntax): Promise<void> => {
    const { label } = TOOLS[build.tool]
    const stamp = build.tool === 'gradle' ? fingerprint(build.watchFiles) : build.missing.join(' ')
    const { variables, from } = await envOf(shell)
    orca.log(`asking ${label} for the tasks of ${build.dir}, with the variables of ${from}: ${command}`)
    const result = await runTool(label, command, build.dir, variables, TIMEOUT_MS)
    const tasks = result.ok && build.tool === 'gradle' ? parseTasksOutput(result.stdout) : null
    const failure = /JAVA_HOME/.test(result.message) ? `${result.message}\n\n${noJavaHint(from)}` : result.message
    const error = !result.ok ? failure : tasks && Object.keys(tasks).length === 0 ? 'Gradle listed no tasks.' : null
    orca.log(`${label} ${error ? `did not list the tasks of ${build.name}: ${error}` : `listed the tasks of ${build.name}`}`)
    if (!error) return save(build.id, { fingerprint: stamp, listedAt: Date.now(), tasks, error })
    // The variables may be the cause: the next try reads them anew.
    envs.clear()
    const previous = get(build.id)
    lists.set(build.id, { fingerprint: previous?.fingerprint ?? stamp, listedAt: previous?.listedAt ?? Date.now(), tasks: previous?.tasks ?? null, error })
  }

  return {
    get,
    /** The list when it is in memory already: the builds the panel showed. */
    peek: (buildId: string): TaskList | null => lists.get(buildId) ?? null,
    isListing: (buildId: string): boolean => listing.has(buildId),
    /** Runs `command` in the build's folder in the background, with the variables of that shell; `changed` is called when it is done. */
    request: (build: BuildDef, command: string, shell: ShellSyntax): void => {
      const { id } = build
      if (listing.has(id)) return
      listing.add(id)
      void ask(build, command, shell)
        // Only saving can fail here; memory has the list.
        .catch((error) => orca.log(`saving a task list failed: ${String(error)}`))
        .finally(() => {
          listing.delete(id)
          changed(id)
        })
    }
  }
}
