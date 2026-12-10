// The command lines Gradle runs with, quoted for the terminal's shell. Pure logic.
import type { ShellSyntax } from './types'

/** Quotes a value for POSIX shells unless it is made only of safe characters. */
export const shellQuote = (value: string): string =>
  /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`

/** Quotes a value for PowerShell: single quotes, with embedded ones doubled. */
export const powershellQuote = (value: string): string => `'${value.replace(/'/g, "''")}'`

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
 * The Gradle program for a build: its wrapper, or a local installation. `path` is the "Local Gradle"
 * setting: '' for `gradle` on the PATH, a Gradle home folder (`home: true`), or an executable.
 */
export type GradleProgram = { kind: 'wrapper'; dir: string } | { kind: 'local'; path: string; home: boolean }

/** The wrapper when the distribution setting says so and the build has one; else the local installation. */
export const gradleProgram = (wrapperDir: string | null, distribution: 'wrapper' | 'local', localPath: string, home: boolean): GradleProgram =>
  distribution === 'wrapper' && wrapperDir
    ? { kind: 'wrapper', dir: wrapperDir }
    : { kind: 'local', path: localPath.trim().replace(/\\/g, '/').replace(/\/+$/, ''), home }

/** What rows show as the command's first word. */
export const gradleLabel = (program: GradleProgram): string => (program.kind === 'wrapper' ? 'gradlew' : 'gradle')

const localExecutable = (program: Extract<GradleProgram, { kind: 'local' }>, windows: boolean): string =>
  program.home ? `${program.path}/bin/gradle${windows ? '.bat' : ''}` : program.path

const withExtra = (args: string, extraArgs: string): string => [args, extraArgs.trim()].filter(Boolean).join(' ')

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

/** The line for a Gradle row: enter the build folder, then run the tasks with the build's program, one step after the other. */
export const buildGradleCommand = (
  buildDir: string,
  program: GradleProgram,
  steps: readonly string[],
  shell: ShellSyntax = 'posix',
  extraArgs = '',
  stepFile = ''
): string => {
  const powershell = shell === 'powershell'
  let exe: string
  if (program.kind === 'wrapper') {
    const same = program.dir === buildDir
    if (powershell) exe = same ? '.\\gradlew.bat' : `& ${powershellQuote(`${program.dir}/gradlew.bat`)}`
    else exe = same ? './gradlew' : shellQuote(`${program.dir}/gradlew`)
  } else if (!program.path) {
    exe = 'gradle'
  } else {
    exe = powershell ? `& ${powershellQuote(localExecutable(program, true))}` : shellQuote(localExecutable(program, false))
  }
  return inFolder(buildDir, chain(steps.map((args) => `${exe} ${withExtra(args, extraArgs)}`), shell, stepFile), shell)
}

/** Quotes a value for cmd.exe, which runs the task listing on Windows. */
const cmdQuote = (value: string): string => `"${value.replace(/\//g, '\\').replace(/"/g, '""')}"`

/** The command the worker runs (through a shell, in the build folder) to list every task of a build. */
export const gradleTasksCommand = (program: GradleProgram, windows: boolean, extraArgs = ''): string => {
  const quote = windows ? cmdQuote : shellQuote
  let exe: string
  if (program.kind === 'wrapper') exe = quote(`${program.dir}/gradlew${windows ? '.bat' : ''}`)
  else exe = program.path ? quote(localExecutable(program, windows)) : 'gradle'
  return `${exe} ${withExtra('tasks --all --console=plain -q', extraArgs)}`
}
