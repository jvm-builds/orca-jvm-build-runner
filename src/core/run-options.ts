// The options of the app a task starts, as IntelliJ's run configurations have them: environment variables, Spring
// profiles, JVM options and program arguments. Saved with the before / after commands of a row (core/hooks.ts), and only
// from what the person typed. Nothing depends on a task's name: each option goes where any task that starts a JVM finds
// it. Pure logic.
import type { RunTool } from './types'

export type EnvVar = { name: string; value: string }

export type AppOptions = {
  env: EnvVar[]
  /** "dev,local": they become SPRING_PROFILES_ACTIVE. */
  profiles: string
  /** For the app's JVM: "-Xmx1g -Dfeature.x=on". */
  jvm: string
  /** For the app's main method. */
  args: string
}

export const NO_OPTIONS: AppOptions = { env: [], profiles: '', jvm: '', args: '' }

export const MAX_OPTION = 2000
export const MAX_ENV = 50

/** What a shell takes as a variable's name, in POSIX shells and PowerShell alike. */
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/

/** Where the Gradle init script finds a run's JVM options and arguments: as JSON, so that no word is split twice. */
export const GRADLE_OPTIONS_VAR = 'JVM_BUILD_RUNNER_OPTIONS'

/** "NAME=value" lines, as the editor has them. Throws on a line that is not one. */
export const parseEnv = (text: string): EnvVar[] => {
  const env: EnvVar[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const at = line.indexOf('=')
    const name = (at < 0 ? line : line.slice(0, at)).trim()
    if (at < 0 || !ENV_NAME.test(name)) throw new Error(`Write each environment variable as NAME=value on a line of its own: "${line.slice(0, 40)}" is not one.`)
    env.push({ name, value: line.slice(at + 1).trim() })
  }
  return env
}

export const envText = (env: readonly EnvVar[]): string => env.map(({ name, value }) => `${name}=${value}`).join('\n')

/** The last of the same name counts, in the place of the first. */
const lastWins = <T>(items: readonly T[], keyOf: (item: T) => string): T[] => {
  const kept = new Map<string, T>()
  for (const item of items) kept.set(keyOf(item), item)
  return [...kept.values()]
}

/** "dev local, test" -> "dev,local,test". */
const cleanProfiles = (text: string): string =>
  text
    .split(/[\s,]+/)
    .filter(Boolean)
    .join(',')

const cleanText = (text: string, what: string): string => {
  const line = text.trim()
  if (/[\r\n]/.test(line)) throw new Error(`Write the ${what} on one line.`)
  if (line.length > MAX_OPTION) throw new Error(`Use ${what} of at most ${MAX_OPTION} characters.`)
  return line
}

/** The options as saved. Throws on what cannot be typed into a terminal. */
export const cleanOptions = ({ env = [], profiles = '', jvm = '', args = '' }: Partial<AppOptions>): AppOptions => {
  if (env.length > MAX_ENV) throw new Error(`Use at most ${MAX_ENV} environment variables.`)
  for (const { name, value } of env) {
    if (!ENV_NAME.test(name)) throw new Error(`"${name.slice(0, 40)}" cannot be the name of an environment variable: use letters, digits and _.`)
    cleanText(value, `value of ${name}`)
  }
  return {
    env: lastWins(
      env.map(({ name, value }) => ({ name, value: value.trim() })),
      (one) => one.name
    ),
    profiles: cleanProfiles(cleanText(profiles, 'Spring profiles')),
    jvm: cleanText(jvm, 'JVM options'),
    args: cleanText(args, 'program arguments')
  }
}

export const hasOptions = (options: Partial<AppOptions> | undefined): boolean =>
  Boolean(options && ((options.env?.length ?? 0) > 0 || options.profiles || options.jvm || options.args))

/** The lines of a row's tooltip that give its options. */
export const optionsText = (options: Partial<AppOptions> | undefined): string[] =>
  options
    ? [
        ...(options.env?.length ? [`Environment: ${options.env.map(({ name, value }) => `${name}=${value}`).join(' ')}`] : []),
        ...(options.profiles ? [`Spring profiles: ${options.profiles}`] : []),
        ...(options.jvm ? [`JVM options: ${options.jvm}`] : []),
        ...(options.args ? [`Program arguments: ${options.args}`] : [])
      ]
    : []

/** The words of a line of options: quotes, single or double, keep spaces in a word and are taken away. */
export const splitWords = (text: string): string[] => {
  const words: string[] = []
  let word: string | null = null
  let quote = ''
  for (const char of text) {
    if (quote) {
      if (char === quote) quote = ''
      else word += char
    } else if (char === '"' || char === "'") {
      quote = char
      word ??= ''
    } else if (/\s/.test(char)) {
      if (word !== null) words.push(word)
      word = null
    } else {
      word = (word ?? '') + char
    }
  }
  if (word !== null) words.push(word)
  return words
}

/**
 * How JVM options reach the app and the tests of a Maven build. As properties of the command line when its poms let
 * them through: `argLine` is then what the poms already give the tests, which -DargLine would replace. Else through
 * JAVA_TOOL_OPTIONS, which every JVM reads, Maven's own too; `why` says why.
 */
export type MavenJvm = { kind: 'argLine'; argLine: string } | { kind: 'tool-options'; why: string }

/** What a run gets from its options: variables set in its terminal, and words added to each step of its tool. */
export type RunSetup = { env: [name: string, value: string][]; args: string[] }

export type SetupContext = {
  /** The Gradle init script that adds JVM options and arguments to the tasks that start a JVM (services/gradle-init.ts). */
  initScript: () => string
  maven?: MavenJvm
}

export const runSetup = (options: Partial<AppOptions> | undefined, tool: RunTool, { initScript, maven }: SetupContext): RunSetup => {
  const { env, profiles, jvm, args } = { ...NO_OPTIONS, ...options }
  const vars: [string, string][] = env.map(({ name, value }) => [name, value])
  if (profiles) vars.push(['SPRING_PROFILES_ACTIVE', profiles])
  const extra: string[] = []
  // A script is no JVM of ours: it gets the variables alone.
  if (tool === 'gradle' && (jvm || args)) {
    vars.push([GRADLE_OPTIONS_VAR, JSON.stringify({ jvm: splitWords(jvm), args: splitWords(args) })])
    extra.push('-I', initScript())
  }
  if (tool === 'maven') {
    if (jvm && maven?.kind === 'tool-options') {
      const own = vars.find(([name]) => name === 'JAVA_TOOL_OPTIONS')?.[1]
      vars.push(['JAVA_TOOL_OPTIONS', own ? `${own} ${jvm}` : jvm])
    } else if (jvm) {
      const before = maven?.kind === 'argLine' ? maven.argLine : ''
      extra.push(`-Dspring-boot.run.jvmArguments=${jvm}`, `-DargLine=${[before, jvm].filter(Boolean).join(' ')}`)
    }
    if (args) extra.push(`-Dspring-boot.run.arguments=${args}`, `-Dexec.args=${args}`)
  }
  return { env: lastWins(vars, ([name]) => name), args: extra }
}
