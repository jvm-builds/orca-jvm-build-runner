// What the command editor knows of a build's tasks. No build tool is ever asked here: Maven's are in its files, and
// for Gradle its last list answers, or the list of the same build in another worktree, or the build files.
import type { BuildDef, GradleBuild, ModuleTasks } from '../core/build'
import { lineError } from '../core/command-line'
import { complete, completeLine, indexMaven, indexTasks, notesOn, unknownTasks, type TaskIndex } from '../core/complete'
import { mavenLine } from '../core/maven-words'
import { byUse, splitKey } from '../core/runner-state'
import type { CommandHelp, UsageEntry } from '../core/types'
import { expandKey, shareKey, type Worktree } from '../core/worktrees'
import type { TaskLists } from './task-lists'

type Known = { index: TaskIndex; source: CommandHelp['source'] }

export type CommandHelper = ReturnType<typeof createCommandHelp>

export const createCommandHelp = (lists: TaskLists) => {
  /** Made once per list: a big build has thousands of tasks, and every key press asks. */
  const indexes = new WeakMap<ModuleTasks, TaskIndex>()
  const indexOf = (tasks: ModuleTasks): TaskIndex => {
    const index = indexes.get(tasks) ?? indexTasks(tasks)
    indexes.set(tasks, index)
    return index
  }

  const knownToGradle = (build: GradleBuild, worktrees: readonly Worktree[]): Known => {
    const own = lists.get(build.id)?.tasks
    if (own) return { index: indexOf(own), source: 'listed' }
    const [newest] = expandKey(shareKey(build.id, worktrees), worktrees)
      .map((id) => lists.get(id))
      .filter((list) => list?.tasks)
      .sort((a, b) => (b?.listedAt ?? 0) - (a?.listedAt ?? 0))
    return newest?.tasks ? { index: indexOf(newest.tasks), source: 'other' } : { index: indexOf(build.tasks), source: 'files' }
  }

  const known = (build: BuildDef, module: string | null, worktrees: readonly Worktree[]): Known =>
    build.tool === 'gradle' ? knownToGradle(build, worktrees) : { index: indexMaven(build, module), source: build.missing.length > 0 ? 'files' : 'listed' }

  /** The paths of the build's tasks run from the panel, most used first. */
  const usedIn = ({ id, tool }: BuildDef, usage: readonly UsageEntry[], worktrees: readonly Worktree[]): string[] => {
    const node = shareKey(id, worktrees)
    const paths = [...usage]
      .sort(byUse)
      .map(({ key }) => splitKey(key))
      .flatMap(({ projectPath, script }) => {
        const module = projectPath.startsWith(`${node}|:`) ? projectPath.slice(node.length + 1) : null
        if (tool === 'maven') return module || projectPath === node ? script : []
        return module ? `${module}:${script}` : []
      })
    return [...new Set(paths)]
  }

  return {
    /** The tasks of a line that the build is not known to have. `certain`: the tool listed all it has. */
    unknown: (build: BuildDef, line: string, worktrees: readonly Worktree[]): { tasks: string[]; certain: boolean } => {
      const { index, source } = known(build, null, worktrees)
      return { tasks: unknownTasks(index, line), certain: source === 'listed' }
    },
    /** Suggestions for the word at the cursor, and what to know about the rest of the line. */
    help: (build: BuildDef, module: string | null, line: string, cursor: number, usage: readonly UsageEntry[], worktrees: readonly Worktree[]): CommandHelp => {
      const { index, source } = known(build, module, worktrees)
      const found = complete(index, line, cursor, module, usedIn(build, usage, worktrees))
      return { ...found, notes: notesOn(index, line, module, source === 'listed', found), source }
    },
    /** The line as it is saved and run, or an error that says what is wrong with it. `alsoMake` is the setting "Maven: Build needed modules". */
    ready: (build: BuildDef, module: string | null, line: string, worktrees: readonly Worktree[], alsoMake: boolean): string => {
      const error = lineError(line)
      if (error) throw new Error(error)
      const spelled = completeLine(known(build, module, worktrees).index, line, module)
      return build.tool === 'maven' ? mavenLine(build, spelled, module, alsoMake) : spelled
    }
  }
}
