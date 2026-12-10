// The variables Gradle and Maven get when the worker runs them: those of the person's own shell, as in a terminal. The
// worker has few of them, and often a PATH without java: Orca takes the PATH from that shell too, but it starts its
// plugins before it has the answer, and gives up on a shell that needs more than ten seconds.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { userInfo } from 'node:os'
import { shellQuote } from '../core/build-command'
import { isWindows, stop } from '../core/tool-run'
import type { ShellSyntax } from '../core/types'

export type Variables = Record<string, string | undefined>

/** `from` names the shell that has these variables. */
export type ToolEnv = { variables: Variables; from: string }

type Shell = { name: string; program: string; args: string[] }

/** What a shell reads when it starts can take long, most of all right after the computer started. */
const TIMEOUT_MS = 60_000

/** Around the answer: the person's own files may print something too. */
const MARK = '__JVM_BUILD_RUNNER__'

/**
 * For PowerShell. The worker's variables lack most of those of Windows, so they are added: the person's before the
 * machine's. Some are made of others, such as JAVA_HOME of "%JAVA_21%" or "%ProgramFiles%\Java\jdk-21".
 */
const PRINT_ON_WINDOWS = `
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$env:ProgramFiles = [Environment]::GetFolderPath('ProgramFiles')
foreach ($scope in 'User', 'Machine') {
  $kept = [Environment]::GetEnvironmentVariables($scope)
  foreach ($name in $kept.Keys) {
    if (-not [Environment]::GetEnvironmentVariable($name)) { [Environment]::SetEnvironmentVariable($name, $kept[$name]) }
  }
}
$all = @{}
$now = [Environment]::GetEnvironmentVariables()
foreach ($name in $now.Keys) { $all[$name] = [Environment]::ExpandEnvironmentVariables($now[$name]) }
[Console]::Write('${MARK}' + (ConvertTo-Json -Compress $all) + '${MARK}')`

/** Where Git for Windows is usually installed, or where the PATH has it. Never the bash.exe of Windows itself, which starts WSL. */
const gitBash = (): string | undefined => {
  const { SystemDrive = 'C:', LOCALAPPDATA = '', PATH = '' } = process.env
  const onPath = PATH.split(';').flatMap((dir) => {
    const [, git, scoop] = /^(?:(.*)\\cmd|(.*\\scoop)\\shims)\\?$/i.exec(dir) ?? []
    return git ?? (scoop ? `${scoop}\\apps\\git\\current` : [])
  })
  return [...onPath, `${SystemDrive}\\Program Files\\Git`, `${LOCALAPPDATA}\\Programs\\Git`].map((git) => `${git}\\bin\\bash.exe`).find(existsSync)
}

const loginShell = (): string => {
  try {
    return userInfo().shell || '/bin/sh'
  } catch {
    // A user the system has no entry for, as in some containers.
    return '/bin/sh'
  }
}

/** The shells to ask, until one answers. The person's own comes first; on Windows the last one reads none of their files. */
const shellsFor = (syntax: ShellSyntax): Shell[] => {
  if (!isWindows()) {
    const program = loginShell()
    return [{ name: program, program, args: ['-ilc', `printf ${MARK}; env; printf ${MARK}`] }]
  }
  const powershell = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
  const print = ['-NonInteractive', '-Command', PRINT_ON_WINDOWS]
  const bash = gitBash()
  // Like Orca: PowerShell 7 where it is installed. In Git Bash, a Windows program is told what its paths are to Windows.
  const own: Shell[] =
    syntax === 'powershell'
      ? [{ name: 'PowerShell', program: 'pwsh.exe', args: print }, { name: 'PowerShell', program: powershell, args: print }]
      : bash
        ? [{ name: 'Git Bash', program: bash, args: ['-ilc', [powershell, '-NoProfile', ...print].map(shellQuote).join(' ')] }]
        : []
  return [...own, { name: 'Windows', program: powershell, args: ['-NoProfile', ...print] }]
}

/** Reads what `env` prints. A line that names no variable goes on with the value of the last one. */
export const readLines = (text: string): Variables => {
  const variables: Variables = {}
  let last = ''
  for (const line of text.trimEnd().split('\n')) {
    const [, name, value] = /^([^=\s]+)=(.*)$/.exec(line) ?? []
    if (name) variables[(last = name)] = value
    else if (last) variables[last] += `\n${line}`
  }
  return variables
}

const ask = async ({ program, args }: Shell): Promise<Variables> => {
  const answer = await new Promise<string>((resolve, reject) => {
    const child = spawn(program, args, {
      // The variable Orca sets when it asks for the PATH: with it, the person's files can leave out what only a terminal needs.
      env: { ...process.env, ORCA_SHELL_PATH_PROBE: '1' },
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      // Elsewhere, an interactive shell would take over the terminal Orca was started from.
      detached: !isWindows()
    })
    const timer = setTimeout(() => {
      stop(child, 'SIGKILL')
      reject(new Error(`no answer within ${TIMEOUT_MS / 1000} seconds`))
    }, TIMEOUT_MS)
    let text = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk) => {
      text += String(chunk)
      const [, found, rest] = text.split(MARK)
      // At once: what the person's files left running can keep the output open.
      if (rest !== undefined) resolve(found)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', () => {
      clearTimeout(timer)
      reject(new Error('it ended without an answer'))
    })
  })
  const { ORCA_SHELL_PATH_PROBE: _, ...variables } = isWindows() ? (JSON.parse(answer) as Variables) : readLines(answer)
  return variables
}

/** Asks the shell that the setting "Terminal: Shell syntax" names. Never fails: the worker's own variables are the last resort. */
export const toolEnv = async (syntax: ShellSyntax, log: (message: string) => void): Promise<ToolEnv> => {
  for (const shell of shellsFor(syntax)) {
    try {
      return { variables: await ask(shell), from: shell.name }
    } catch (error) {
      log(`${shell.name} did not give its variables: ${String(error)}`)
    }
  }
  return { variables: process.env, from: 'Orca' }
}

/** What to add when a tool does not find Java with the variables of this shell. */
export const noJavaHint = (from: string): string =>
  `This ran with the variables of ${from}, so java must be found there.` +
  (isWindows() ? ' If your terminals run another shell, choose it in the setting "Terminal: Shell syntax".' : '')
