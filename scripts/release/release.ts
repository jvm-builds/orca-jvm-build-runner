// What a release changes, as pure functions: the next version, CHANGELOG.md and the manifest. prepare.ts runs them in
// the release workflow (.github/workflows/release.yml).

export type Bump = 'auto' | 'patch' | 'minor' | 'major'

export const BUMPS: readonly Bump[] = ['auto', 'patch', 'minor', 'major']

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/

/**
 * The version after `current`. `auto` reads the subjects of the commits since the last release: a `feat` makes a minor
 * release, anything else a patch. A major one is only ever asked for: below 1.0, even `feat!` is a minor one.
 */
export const nextVersion = (current: string, subjects: readonly string[], bump: Bump): string => {
  const found = VERSION.exec(current)
  if (!found) throw new Error(`"${current}" is not a version such as 0.10.1.`)
  if (subjects.length === 0) throw new Error('Nothing to release: no commit since the last version.')
  const [major, minor, patch] = found.slice(1).map(Number)
  const kind = bump === 'auto' ? (subjects.some((one) => /^feat(\([^)]*\))?!?:/.test(one)) ? 'minor' : 'patch') : bump
  if (kind === 'major') return `${major + 1}.0.0`
  if (kind === 'minor') return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}

const UNRELEASED = /^## Unreleased[ \t]*$/m

/** What the Unreleased section of the changelog holds, trimmed. */
export const unreleasedNotes = (changelog: string): string => {
  const start = UNRELEASED.exec(changelog)
  if (!start) throw new Error('CHANGELOG.md has no "## Unreleased" section.')
  const rest = changelog.slice(start.index + start[0].length)
  const end = rest.search(/^## /m)
  return (end < 0 ? rest : rest.slice(0, end)).trim()
}

/** The changelog with the Unreleased lines moved under the new version, and Unreleased left empty. */
export const cutChangelog = (changelog: string, version: string, date: string): string => {
  const notes = unreleasedNotes(changelog)
  if (!notes) throw new Error('Nothing to release: the Unreleased section of CHANGELOG.md is empty.')
  const start = UNRELEASED.exec(changelog)!
  const rest = changelog.slice(start.index + start[0].length)
  const end = rest.search(/^## /m)
  const after = end < 0 ? '' : rest.slice(end)
  return `${changelog.slice(0, start.index)}## Unreleased\n\n## ${version} (${date})\n\n${notes}\n${after ? `\n${after}` : ''}`
}

/** The manifest with its version changed, and nothing else: its formatting stays. */
export const setVersion = (manifest: string, version: string): string => {
  const pattern = /("version"\s*:\s*")([^"]*)(")/
  if (!pattern.test(manifest)) throw new Error('orca-plugin.json has no "version".')
  return manifest.replace(pattern, `$1${version}$3`)
}

export const versionOf = (manifest: string): string => (JSON.parse(manifest) as { version?: string }).version ?? ''

/** The message of the release's tag, which GitHub shows: never the version alone. */
export const tagMessage = (version: string, summary: string): string => {
  const words = summary.trim()
  if (!words) throw new Error('Give the summary: what changed, in a few words.')
  if (/[\r\n]/.test(words)) throw new Error('Write the summary on one line.')
  if (/^JVM Build Runner\b/i.test(words)) throw new Error('Give the summary alone: "JVM Build Runner X.Y.Z:" comes before it.')
  return `JVM Build Runner ${version}: ${words}`
}
