// Package manager detection and run-command building. Pure logic over a tiny file port.
import type { PackageManager, ShellSyntax } from './types'

export type FileReader = { readText: (path: string) => string | null }

const MANAGERS: readonly PackageManager[] = ['npm', 'yarn', 'pnpm', 'bun']

/** Checked in order: the first lock file found wins. */
const LOCK_FILES: readonly [string, PackageManager][] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm']
]

export const isPackageManager = (value: unknown): value is PackageManager =>
  typeof value === 'string' && (MANAGERS as readonly string[]).includes(value)

/** Reads package.json's `packageManager` field, e.g. "pnpm@9.1.0" -> "pnpm". */
export const parsePackageManagerField = (value: unknown): PackageManager | null => {
  if (typeof value !== 'string') return null
  const name = value.split('@')[0]
  return isPackageManager(name) ? name : null
}

const joinPath = (dir: string, name: string): string => (dir.endsWith('/') ? dir + name : `${dir}/${name}`)

const parentOf = (dir: string): string => {
  const index = dir.replace(/\/+$/, '').lastIndexOf('/')
  return index <= 0 ? '/' : dir.slice(0, index)
}

/**
 * Walks from the project folder up to the workspace root looking for a lock file, so a
 * package inside a pnpm/yarn monorepo uses the root's manager. Falls back to `fallback`.
 */
export const detectPackageManager = (
  files: FileReader,
  projectPath: string,
  rootPath: string,
  declared: PackageManager | null,
  fallback: PackageManager
): PackageManager => {
  if (declared) return declared
  let dir = projectPath
  for (;;) {
    for (const [lockFile, manager] of LOCK_FILES) {
      if (files.readText(joinPath(dir, lockFile)) !== null) return manager
    }
    if (dir === rootPath || !dir.startsWith(rootPath)) break
    const parent = parentOf(dir)
    if (parent === dir) break
    dir = parent
  }
  return fallback
}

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

export const getRunCommand = (manager: PackageManager, script: string, shell: ShellSyntax = 'posix'): string =>
  `${manager}${manager === 'yarn' ? '' : ' run'} ${argQuote(shell)(script)}`

export const isShellSyntax = (value: unknown): value is ShellSyntax => value === 'posix' || value === 'powershell'

/** Enters a folder, then runs `run`, in the syntax of the terminal's shell. */
const inFolder = (path: string, run: string, shell: ShellSyntax): string =>
  shell === 'powershell' ? `Set-Location -LiteralPath ${powershellQuote(path)} -ErrorAction Stop; ${run}` : `cd ${shellQuote(path)} && ${run}`

/** The line typed into the new terminal: enter the project folder, then run the script. */
export const buildTerminalCommand = (projectPath: string, manager: PackageManager, script: string, shell: ShellSyntax = 'posix'): string =>
  inFolder(projectPath, getRunCommand(manager, script, shell), shell)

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
