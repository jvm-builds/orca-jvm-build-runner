// What the command editor knows of a build's tasks. Gradle is never asked here: its last list answers, or the
// list of the same build in another worktree, or the few tasks the build files name.
import { lineError } from '../core/command-line'
import { complete, completeLine, indexTasks, notesOn, type TaskIndex } from '../core/complete'
import { buildNodeId, type GradleBuildDef, type ModuleTasks } from '../core/gradle'
import { byUse, splitKey } from '../core/runner-state'
import type { CommandHelp, UsageEntry } from '../core/types'
import { expandKey, shareKey, type Worktree } from '../core/worktrees'
import type { TaskLists } from './gradle-tasks'

type Known = { index: TaskIndex; source: CommandHelp['source'] }

export const createCommandHelp = (lists: TaskLists) => {
  /** Made once per list: a big build has thousands of tasks, and every key press asks. */
  const indexes = new WeakMap<ModuleTasks, TaskIndex>()
  const indexOf = (tasks: ModuleTasks): TaskIndex => {
    const index = indexes.get(tasks) ?? indexTasks(tasks)
    indexes.set(tasks, index)
    return index
  }

  const known = (build: GradleBuildDef, worktrees: readonly Worktree[]): Known => {
    const own = lists.get(build.dir)?.tasks
    if (own) return { index: indexOf(own), source: 'gradle' }
    const scheme = buildNodeId('')
    const [newest] = expandKey(shareKey(buildNodeId(build.dir), worktrees), worktrees)
      .map((node) => lists.get(node.slice(scheme.length)))
      .filter((list) => list?.tasks)
      .sort((a, b) => (b?.listedAt ?? 0) - (a?.listedAt ?? 0))
    return newest?.tasks ? { index: indexOf(newest.tasks), source: 'other' } : { index: indexOf(build.fileTasks), source: 'files' }
  }

  /** The paths of the build's tasks run from the panel, most used first. */
  const usedIn = (build: GradleBuildDef, usage: readonly UsageEntry[], worktrees: readonly Worktree[]): string[] => {
    const node = shareKey(buildNodeId(build.dir), worktrees)
    return [...usage]
      .sort(byUse)
      .map(({ key }) => splitKey(key))
      .filter(({ projectPath }) => projectPath.startsWith(`${node}|:`))
      .map(({ projectPath, script }) => `${projectPath.slice(node.length + 1)}:${script}`)
  }

  return {
    /** Suggestions for the word at the cursor, and what to know about the rest of the line. */
    help: (build: GradleBuildDef, module: string | null, line: string, cursor: number, usage: readonly UsageEntry[], worktrees: readonly Worktree[]): CommandHelp => {
      const { index, source } = known(build, worktrees)
      const found = complete(index, line, cursor, module, usedIn(build, usage, worktrees))
      return { ...found, notes: notesOn(index, line, module, source === 'gradle', found), source }
    },
    /** The line as it is saved and run, or an error that says what is wrong with it. */
    ready: (build: GradleBuildDef, module: string | null, line: string, worktrees: readonly Worktree[]): string => {
      const error = lineError(line)
      if (error) throw new Error(error)
      return completeLine(known(build, worktrees).index, line, module)
    }
  }
}
