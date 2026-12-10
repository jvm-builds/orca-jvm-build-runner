// What differs between the build tools in small pieces: their names, their programs, their options.
import type { Tool } from './types'

type ToolFacts = {
  label: string
  /** The program of an installation, and the script a repository brings along. */
  program: string
  wrapper: string
  /** What both end with on Windows, outside of POSIX shells. */
  windows: string
  /** Options whose value is the next word, which is then no task. */
  optionsWithValue: ReadonlySet<string>
}

export const TOOLS: Record<Tool, ToolFacts> = {
  gradle: {
    label: 'Gradle',
    program: 'gradle',
    wrapper: 'gradlew',
    windows: '.bat',
    optionsWithValue: new Set([
      '-x', '--exclude-task', '-p', '--project-dir', '-I', '--init-script', '-g', '--gradle-user-home',
      '-c', '--settings-file', '-b', '--build-file', '--console', '--warning-mode', '--priority', '--tests',
      '--max-workers', '--args', '--configuration', '--dependency'
    ])
  },
  maven: {
    label: 'Maven',
    program: 'mvn',
    wrapper: 'mvnw',
    windows: '.cmd',
    optionsWithValue: new Set([
      '-pl', '--projects', '-P', '--activate-profiles', '-f', '--file', '-D', '--define', '-T', '--threads', '-rf', '--resume-from',
      '-s', '--settings', '-gs', '--global-settings', '-t', '--toolchains', '-gt', '--global-toolchains', '-l', '--log-file',
      '-b', '--builder', '--color', '-emp', '--encrypt-master-password', '-ep', '--encrypt-password',
      // Maven 4
      '-ps', '--project-settings', '-is', '--install-settings', '-it', '--install-toolchains', '-af', '--at-file',
      '-fos', '--fail-on-severity', '-canf', '--cache-artifact-not-found', '-sadp', '--strict-artifact-descriptor-policy'
    ])
  }
}

/** Both names of the wrapper: a repository may bring only one of them. */
export const wrapperFiles = (tool: Tool): string[] => [TOOLS[tool].wrapper, TOOLS[tool].wrapper + TOOLS[tool].windows]
