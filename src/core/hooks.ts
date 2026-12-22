// Commands the person attaches to a task or a saved command: one runs before it, one after it, in the task's terminal
// and from the worktree's folder. They only ever come from what the person typed in the panel, and so do scripts
// (core/scripts.ts), which run in the same way. Pure logic.
import { powershellQuote, shellQuote } from './build-command'
import { cleanOptions, hasOptions, optionsText, type AppOptions } from './run-options'
import type { ShellSyntax } from './types'

/**
 * `always`: the after command also runs when the task, or the before command, failed or was stopped. The options of
 * the app (core/run-options.ts) are saved with them, each only when it is set: the editor of a row has them all.
 * `keepsRunning`: it runs until it is stopped, such as a server, so an agent does not wait for its end. Only saved when set.
 */
export type Hooks = { before: string; after: string; always: boolean; keepsRunning?: boolean } & Partial<AppOptions>

/** The hooks of a task, under the key of its row (core/runner-state.ts). */
export type HookEntry = Hooks & { key: string }

export const MAX_HOOK = 500

/** What a run's step file holds, read back: the step it is at, and the hook that runs, or where it ended. */
export type Progress = {
  step: number
  hook: 'before' | 'after' | null
  /** The before command failed: the task did not start, and an after command that runs always followed. */
  skipped: boolean
  /** The task started: its before command, if any, succeeded. Only said by a command with several steps or with hooks. */
  begun: boolean
  /** Once the after command runs: what the task, or the before command that failed, ended with. */
  code?: number
}

/** One hook as it is saved: one line, as a terminal takes it. */
const cleanOne = (text: string, which: string): string => {
  const line = text.trim()
  if (/[\r\n]/.test(line)) throw new Error(`Write the ${which} command on one line: join commands with && or ;.`)
  if (line.length > MAX_HOOK) throw new Error(`Use a ${which} command of at most ${MAX_HOOK} characters.`)
  return line
}

/** Only the options that are set. */
const setOptions = (options: AppOptions): Partial<AppOptions> =>
  Object.fromEntries(Object.entries(options).filter(([, value]) => (Array.isArray(value) ? value.length > 0 : value !== '')))

/** The hooks as saved, or null when both commands and all options are empty, and it does not keep running. Throws on what cannot be typed into a terminal. */
export const cleanHooks = ({ before, after, always, keepsRunning, ...options }: Hooks): Hooks | null => {
  const hooks = { before: cleanOne(before, 'before'), after: cleanOne(after, 'after') }
  const set = setOptions(cleanOptions(options))
  const keeps = keepsRunning ? { keepsRunning: true } : {}
  return hooks.before || hooks.after || hasOptions(set) || keepsRunning ? { ...hooks, always: Boolean(always && hooks.after), ...keeps, ...set } : null
}

/** What a script can have: no JVM of the plugin's, and its own line chains commands. */
export const scriptHooks = ({ env, profiles, keepsRunning }: Hooks): Hooks => ({
  before: '',
  after: '',
  always: false,
  ...(keepsRunning ? { keepsRunning } : {}),
  ...(env ? { env } : {}),
  ...(profiles ? { profiles } : {})
})

/** The commands alone, as a run keeps them: never the options, whose values may be secrets. */
export const hookCommands = (hooks: Hooks | undefined): Hooks | undefined =>
  hasHooks(hooks) ? { before: hooks.before, after: hooks.after, always: hooks.always } : undefined

export const hasHooks = (hooks: Hooks | undefined): hooks is Hooks => Boolean(hooks && (hooks.before || hooks.after))

/** The lines of a row's tooltip that say what runs around it, and with which options. */
export const hooksText = (hooks: Hooks | undefined): string[] =>
  hooks
    ? [
        hooks.before && `Before: ${hooks.before}`,
        hooks.after && `After${hooks.always ? ', also when it fails or is stopped' : ''}: ${hooks.after}`,
        hooks.keepsRunning ? 'Keeps running: agents do not wait for its end' : '',
        ...optionsText(hooks)
      ].filter(Boolean)
    : []

/** Whether stopping the task runs its after command: ■ then has Ctrl+C typed instead of closing the terminal at once. */
export const stopsGently = (hooks: Hooks | undefined): boolean => Boolean(hooks?.after && hooks.always)

/** Nothing saved yet. */
export const NOT_BEGUN: Progress = { step: 0, hook: null, skipped: false, begun: false }

/**
 * The step file holds how many steps are done (core/build-command.ts), "before" while the before command runs, and gets
 * "after <exit code so far>" added when the after command starts. Null when it holds nothing that can be read yet.
 */
export const parseProgress = (text: string): Progress | null => {
  const words = text.split(/\s+/).filter(Boolean)
  const step = (word: string | undefined): number | null => (word !== undefined && /^\d{1,4}$/.test(word) ? Number(word) : null)
  const last = words.at(-1)
  if (last === undefined) return NOT_BEGUN
  if (last === 'before') return { ...NOT_BEGUN, hook: 'before' }
  if (words.at(-2) === 'after') {
    const skipped = words.at(-3) === 'before'
    return /^-?\d{1,10}$/.test(last) ? { step: step(words.at(-3)) ?? 0, hook: 'after', skipped, begun: !skipped, code: Number(last) } : null
  }
  const done = step(last)
  return done === null ? null : { step: done, hook: null, skipped: false, begun: true }
}

/**
 * The exit file: the task's exit code, then the after command's when it ran. The task's code alone says whether it
 * failed. Null while it is not (completely) written.
 */
export const parseExit = (text: string): { code: number; after?: number } | null => {
  const found = /^\s*(-?\d{1,10})(?:\s+(-?\d{1,10}))?\s*$/.exec(text)
  if (!found) return null
  return found[2] === undefined ? { code: Number(found[1]) } : { code: Number(found[1]), after: Number(found[2]) }
}

/** What the run needs to save its exit code, and where its hooks run. */
export type Around = {
  exitFile: string
  stepFile: string
  /** The worktree's folder. */
  root: string
  hooks?: Hooks
  /** Set in the terminal before anything runs: the before and after commands see them too. */
  env?: readonly (readonly [name: string, value: string])[]
  shell: ShellSyntax
}

/** A script as it is saved. Throws on what cannot be typed into a terminal. */
export const cleanScript = (text: string): string => {
  const line = cleanOne(text, 'script')
  if (!line) throw new Error('Write the command to run.')
  return line
}

/** The exit code a run the person interrupted (Ctrl+C) has, as shells report it. */
export const STOPPED_EXIT_CODE = 130

/** In a subshell, so that its "cd" or "exit" stay there; through eval, so that a typo fails that command alone. */
const ownPosix = (line: string, root: string): string => `( cd ${shellQuote(root)} && eval ${shellQuote(line)} )`

/**
 * POSIX: a subshell whose EXIT trap saves the exit code, and runs the after command first. Without the INT trap, Ctrl+C
 * would save the status of the last command that completed, often 0: a stopped build would look like a successful one.
 * During the after command, Ctrl+C only stops that command: the exit file is still written.
 */
const posixLine = (command: string, { exitFile, stepFile, root, hooks, env = [] }: Around): string => {
  const [exit, steps] = [shellQuote(exitFile), shellQuote(stepFile)]
  const own = (hook: string): string => ownPosix(hook, root)
  const body = hooks?.before ? `echo before >| ${steps} && ${own(hooks.before)} && echo 0 >| ${steps} && ${command}` : command
  let onExit = `echo $? >| ${exit}`
  if (hooks?.after) {
    const after = `echo after $c >> ${steps}; ${own(hooks.after)}; a=$?`
    onExit = `c=$?; trap : INT TERM HUP; a=; ${hooks.always ? after : `if [ $c -eq 0 ]; then ${after}; fi`}; echo $c $a >| ${exit}`
  }
  // In the subshell, so that they end with the run.
  const vars = env.length > 0 ? `export ${env.map(([name, value]) => `${name}=${shellQuote(value)}`).join(' ')}; ` : ''
  return `( trap ${shellQuote(onExit)} EXIT; trap 'exit ${STOPPED_EXIT_CODE}' INT TERM HUP; ${vars}${body} )`
}

/**
 * Runs a command typed by the person, then sets $hook to its exit code: from $?, as a cmdlet that fails leaves no
 * code. Made a script block when it runs, so that a typo fails that command alone, and dot-sourced, as $? does not
 * come out of a script block.
 */
const ownPowershell = (hook: string): string =>
  `$global:LASTEXITCODE = 0; $hookOk = $false; . ([scriptblock]::Create(${powershellQuote(hook)} + [Environment]::NewLine + '$hookOk = $?')); ` +
  '$hook = if ($hookOk) { 0 } elseif ($LASTEXITCODE) { $LASTEXITCODE } else { 1 }'

const goPowershell = (root: string): string => `Set-Location -LiteralPath ${powershellQuote(root)} -ErrorAction Stop`

/** The command of a script: what the person typed, from the worktree's folder. It ends with that command's exit code. */
export const scriptCommand = (line: string, root: string, shell: ShellSyntax): string =>
  shell === 'powershell' ? `${goPowershell(root)}; ${ownPowershell(line)}; $global:LASTEXITCODE = $hook` : ownPosix(line, root)

/**
 * PowerShell: `finally` also runs on Ctrl+C, and the code stays 130 unless the command got to its end. The after
 * command runs there, and its own failure is caught, so that the exit file is always written.
 */
const powershellLine = (command: string, { exitFile, stepFile, root, hooks, env = [] }: Around): string => {
  const [steps, home] = [powershellQuote(stepFile), goPowershell(root)]
  // The terminal is the run's own: they stay in it, as PowerShell 5 has no way to set them for one command.
  const vars = env.map(([name, value]) => `$env:${name} = ${powershellQuote(value)}; `).join('')
  const body = hooks?.before
    ? `[IO.File]::WriteAllText(${steps}, 'before'); ${home}; ${ownPowershell(hooks.before)}; ` +
      `if ($hook -ne 0) { $code = $hook } else { [IO.File]::WriteAllText(${steps}, '0'); ${command}; $code = $LASTEXITCODE }`
    : `${command}; $code = $LASTEXITCODE`
  let [start, after, saved] = ['', '', '"$code"']
  if (hooks?.after) {
    const run = `[IO.File]::AppendAllText(${steps}, " after $code"); try { ${home}; ${ownPowershell(hooks.after)}; $after = " $hook" } catch { $after = ' 1'; $_ | Out-Host }`
    ;[start, after, saved] = [` $after = '';`, hooks.always ? `${run}; ` : `if ($code -eq 0) { ${run} }; `, '"$code$after"']
  }
  return (
    `& { $code = ${STOPPED_EXIT_CODE};${start} try { $global:LASTEXITCODE = 0; ${vars}${body} } catch { $code = 1; throw } ` +
    `finally { ${after}[IO.File]::WriteAllText(${powershellQuote(exitFile)}, ${saved}) } }`
  )
}

/** The command as typed into the terminal: with its hooks, and wrapped so that its exit code lands in the exit file however it ends. */
export const terminalLine = (command: string, around: Around): string => {
  const hooks = hasHooks(around.hooks) ? around.hooks : undefined
  return around.shell === 'powershell' ? powershellLine(command, { ...around, hooks }) : posixLine(command, { ...around, hooks })
}
