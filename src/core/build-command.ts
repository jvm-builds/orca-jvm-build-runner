// The command lines Gradle and Maven run with. Every word is quoted for the shell that reads it, which has no part in
// a command but running its steps in turn. Pure logic.
import { TOOLS } from './tools'
import type { ShellSyntax, Tool } from './types'

/** Quotes a value for POSIX shells unless it is made only of safe characters. */
export const shellQuote = (value: string): string =>
  /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`

/** Quotes a value for PowerShell: single quotes, with embedded ones doubled. Typographic ones end a string there too. */
export const powershellQuote = (value: string): string => `'${value.replace(/['\u2018-\u201b]/g, '$&$&')}'`

/** Quotes one argument in the shell's own way, only when it needs it. */
export const argQuote =
  (shell: ShellSyntax) =>
  (value: string): string => {
    if (shell === 'posix') return shellQuote(value)
    // PowerShell cuts a bare "-Da.b=c" in two at the dot.
    return /^[\w%+=:./-]+$/.test(value) && !/^-.*[.:]/.test(value) ? value : powershellQuote(value)
  }

export const isShellSyntax = (value: unknown): value is ShellSyntax => value === 'posix' || value === 'powershell'

/** Enters a folder, then runs `run`, in the syntax of the terminal's shell. */
const inFolder = (path: string, run: string, shell: ShellSyntax): string =>
  shell === 'powershell' ? `Set-Location -LiteralPath ${powershellQuote(path)} -ErrorAction Stop; ${run}` : `cd ${shellQuote(path)} && ${run}`

/**
 * The program a build runs with: its wrapper, or a local installation. `path` is the "Local installation" setting:
 * '' for the one on the PATH, its home folder (`home: true`), or an executable.
 */
export type Program = { tool: Tool } & ({ kind: 'wrapper'; dir: string } | { kind: 'local'; path: string; home: boolean })

/** The wrapper when the distribution setting says so and the build has one; else the local installation. */
export const programOf = (tool: Tool, wrapperDir: string | null, distribution: 'wrapper' | 'local', localPath: string, home: boolean): Program =>
  distribution === 'wrapper' && wrapperDir
    ? { tool, kind: 'wrapper', dir: wrapperDir }
    : { tool, kind: 'local', path: localPath.trim().replace(/\\/g, '/').replace(/\/+$/, ''), home }

/** What rows show as the command's first word. */
export const programLabel = ({ tool, kind }: Program): string => (kind === 'wrapper' ? TOOLS[tool].wrapper : TOOLS[tool].program)

const localExecutable = ({ tool, path, home }: Extract<Program, { kind: 'local' }>, windows: boolean): string =>
  home ? `${path}/bin/${TOOLS[tool].program}${windows ? TOOLS[tool].windows : ''}` : path

/**
 * Runs each command once the one before succeeded; `stepFile` gets how many did, so that the panel can say
 * which one is on. PowerShell 5 has no "&&".
 */
const chain = (commands: readonly string[], shell: ShellSyntax, stepFile: string): string =>
  commands.reduceRight((rest, command, i) =>
    shell === 'powershell'
      ? `${command}; if ($LASTEXITCODE -eq 0) { ${stepFile && `[IO.File]::WriteAllText(${powershellQuote(stepFile)}, '${i + 1}'); `}${rest} }`
      : `${command} && ${stepFile && `echo ${i + 1} >| ${shellQuote(stepFile)} && `}${rest}`
  )

/** The line for a run: enter the build's folder, then run the steps with its program, one after the other. `extra` goes with each. */
export const buildCommand = (
  dir: string,
  program: Program,
  steps: readonly (readonly string[])[],
  shell: ShellSyntax = 'posix',
  extra: readonly string[] = [],
  stepFile = ''
): string => {
  const { wrapper, program: onPath, windows } = TOOLS[program.tool]
  const powershell = shell === 'powershell'
  let exe: string
  if (program.kind === 'wrapper') {
    const same = program.dir === dir
    if (powershell) exe = same ? `.\\${wrapper}${windows}` : `& ${powershellQuote(`${program.dir}/${wrapper}${windows}`)}`
    else exe = same ? `./${wrapper}` : shellQuote(`${program.dir}/${wrapper}`)
  } else if (!program.path) {
    exe = onPath
  } else {
    exe = powershell ? `& ${powershellQuote(localExecutable(program, true))}` : shellQuote(localExecutable(program, false))
  }
  const commands = steps.map((step) => [exe, ...[...step, ...extra].map(argQuote(shell))].join(' '))
  return inFolder(dir, chain(commands, shell, stepFile), shell)
}

/** Quoting for cmd.exe, which runs the task listing on Windows. */
const cmdQuote = (value: string): string => `"${value.replace(/"/g, '""')}"`
const cmdPath = (path: string): string => cmdQuote(path.replace(/\//g, '\\'))
const cmdArg = (value: string): string => (/^[\w@%+=:,./\\-]+$/.test(value) ? value : cmdQuote(value))

/**
 * What lists every task of a build. Gradle prints them. Maven has no such list: what its run brings are the plugins
 * that were not downloaded yet, whose goals are then read from their files. `profiles` have modules of their own.
 */
const listingOf = (tool: Tool, profiles: readonly string[]): string[] =>
  tool === 'gradle'
    ? ['tasks', '--all', '--console=plain', '-q']
    : ['-B', '-q', 'org.apache.maven.plugins:maven-dependency-plugin:resolve-plugins', '-DexcludeTransitive=true', ...profiles.filter((one) => /^[\w.-]+$/.test(one)).map((one) => `-P${one}`)]

/** The command the worker runs (through a shell, in the build folder) to list every task of a build. */
export const listCommand = (program: Program, windows: boolean, extra: readonly string[] = [], profiles: readonly string[] = []): string => {
  const [pathQuote, quote] = windows ? [cmdPath, cmdArg] : [shellQuote, shellQuote]
  const { wrapper, program: onPath, windows: ending } = TOOLS[program.tool]
  let exe: string
  if (program.kind === 'wrapper') exe = pathQuote(`${program.dir}/${wrapper}${windows ? ending : ''}`)
  else exe = program.path ? pathQuote(localExecutable(program, windows)) : onPath
  return [exe, ...[...listingOf(program.tool, profiles), ...extra].map(quote)].join(' ')
}
