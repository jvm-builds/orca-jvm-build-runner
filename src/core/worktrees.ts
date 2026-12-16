// Pins and run counts belong to a project, not to one of its worktrees: a task pinned in one shows in
// all of them, new ones included. They are stored under shared keys, where the worktree's folder is
// replaced by its project: "gradle:C:/ws/master/build|:app::test" becomes "gradle:{<project>}/build|:app::test".

export type Worktree = {
  id: string
  name: string
  /** Its folder, with forward slashes and none at the end. */
  path: string
  /** The same for every worktree of a project. */
  project: string
  projectName: string | null
}

/** A key or node id without its "gradle:", "maven:" or "shell:" scheme: what is left starts with a folder or a project. */
const split = (key: string): [scheme: string, rest: string] => {
  const scheme = /^(gradle|maven|shell):/.exec(key)?.[0] ?? ''
  return [scheme, key.slice(scheme.length)]
}

const isWithin = (path: string, root: string): boolean => path.startsWith(root) && (path.length === root.length || '/|:'.includes(path[root.length]))

const token = (worktree: Worktree): string => `{${worktree.project}}`

/** The worktree a script key or a node id belongs to: the deepest one, as a worktree can lie inside another. */
export const worktreeOf = (key: string, worktrees: readonly Worktree[]): Worktree | undefined => {
  const [, rest] = split(key)
  let deepest: Worktree | undefined
  for (const one of worktrees) if (isWithin(rest, one.path) && one.path.length > (deepest?.path.length ?? 0)) deepest = one
  return deepest
}

/** The deepest worktree that holds a folder, whose path is written as its system does. */
export const worktreeAt = (dir: string, worktrees: readonly Worktree[], ignoreCase: boolean): Worktree | undefined => {
  const same = (path: string): string => (ignoreCase ? path.toLowerCase() : path)
  const folder = same(dir.replace(/\\/g, '/'))
  const holding = worktrees.filter(({ path }) => folder === same(path) || folder.startsWith(`${same(path)}/`))
  return holding.sort((a, b) => b.path.length - a.path.length)[0]
}

/** The shared key of a script key. A key that is shared already, or of a folder Orca does not list, stays as it is. */
export const shareKey = (key: string, worktrees: readonly Worktree[]): string => {
  const owner = worktreeOf(key, worktrees)
  if (!owner) return key
  const [scheme, rest] = split(key)
  return `${scheme}${token(owner)}${rest.slice(owner.path.length)}`
}

/** The script keys a shared key stands for: one per worktree of its project. */
export const expandKey = (key: string, worktrees: readonly Worktree[]): string[] => {
  const [scheme, rest] = split(key)
  if (!rest.startsWith('{')) return [key]
  const keys = worktrees.filter((one) => rest.startsWith(token(one))).map((one) => `${scheme}${one.path}${rest.slice(token(one).length)}`)
  // Orca can list one folder twice.
  return [...new Set(keys)]
}
