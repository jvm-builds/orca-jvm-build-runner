// The Gradle commands the person saved under a name, kept once per project for all of its worktrees.
import type { OrcaWorkerApi } from 'orca/worker'
import { buildNodeId } from '../core/gradle'
import type { SavedCommand } from '../core/types'
import { shareKey, type Worktree } from '../core/worktrees'
import { createCell } from './cell'
import { isRunId } from './exit-files'

/** A saved command and its build: the shared key of the build's node (see core/worktrees.ts). */
export type StoredCommand = SavedCommand & { build: string }

const asCommands = (raw: unknown): StoredCommand[] =>
  Array.isArray(raw) ? (raw as StoredCommand[]).filter((one) => isRunId(one?.id) && typeof one.build === 'string' && typeof one.name === 'string' && typeof one.line === 'string') : []

const MAX_NAME = 60

/** Those of one build, by name. */
export const commandsOf = (all: readonly StoredCommand[], buildDir: string, worktrees: readonly Worktree[]): StoredCommand[] => {
  const build = shareKey(buildNodeId(buildDir), worktrees)
  // One saved while Orca did not list the worktree has the key of its folder.
  return all.filter((one) => one.build === build || shareKey(one.build, worktrees) === build).sort((a, b) => a.name.localeCompare(b.name))
}

export type Commands = ReturnType<typeof createCommands>

export const createCommands = (orca: OrcaWorkerApi, worktrees: () => Promise<Worktree[]>) => {
  const cell = createCell<StoredCommand[]>(orca, 'commands', asCommands)
  return {
    list: cell.get,
    /** Saves a new command, or the changes to the one with this `id`. */
    save: async (buildDir: string, { id, name, line }: Omit<SavedCommand, 'id'> & { id?: string }): Promise<StoredCommand> => {
      const title = name.trim().replace(/\s+/g, ' ')
      if (!title) throw new Error('Give the command a name.')
      if (title.length > MAX_NAME) throw new Error(`Use a name of at most ${MAX_NAME} characters.`)
      const all = await worktrees()
      const others = commandsOf(await cell.get(), buildDir, all).filter((one) => one.id !== id)
      if (others.some((one) => one.name.toLowerCase() === title.toLowerCase())) throw new Error(`There is already a command named ${title}.`)
      const command = { id: id ?? Date.now().toString(36) + crypto.randomUUID().slice(0, 8), build: shareKey(buildNodeId(buildDir), all), name: title, line }
      await cell.update((list) => (list.some((one) => one.id === command.id) ? list.map((one) => (one.id === command.id ? command : one)) : [...list, command]))
      return command
    },
    /** Forgets a command; answers with what it was. */
    remove: async (id: string): Promise<StoredCommand | undefined> => {
      const command = (await cell.get()).find((one) => one.id === id)
      await cell.update((list) => list.filter((one) => one.id !== id))
      return command
    },
    flush: cell.flush
  }
}
