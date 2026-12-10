// The variables Gradle and Maven get when the worker runs them. Orca gives plugins only a few, and JAVA_HOME is not among
// them. On macOS and Linux that is enough: the PATH is the one of the person's shell, so it has java. On Windows java is
// often found through JAVA_HOME alone, so what Orca left out is read from where Windows keeps it.
import { execFile } from 'node:child_process'
import { isWindows } from '../core/tool-run'

export type Variables = Record<string, string | undefined>

const TIMEOUT_MS = 10_000

/**
 * PowerShell starts with the worker's variables. It adds those that are missing, the person's before the machine's, and
 * prints all of them. Some are made of others, such as JAVA_HOME of "%JAVA_21%" or "%ProgramFiles%\Java\jdk-21".
 */
const SCRIPT = `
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
ConvertTo-Json -Compress $all`

const completed = (): Promise<Variables> =>
  new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { timeout: TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
      try {
        resolve(JSON.parse(String(stdout)) as Variables)
      } catch {
        reject(error ?? new Error('PowerShell gave no answer'))
      }
    })
  })

/** Read anew each time: a JAVA_HOME that was just set counts without a restart of Orca. */
export const toolEnv = async (): Promise<Variables> => (isWindows() ? completed() : process.env)

/** What to say when a tool does not find Java here, as the same tool finds it in a terminal. */
export const noJavaHint = (): string =>
  `Your terminals may set JAVA_HOME on their own, but this runs outside of them. ` +
  (isWindows() ? 'Set it in the environment variables of Windows.' : 'Put java on the PATH of your login shell, then restart Orca.')
