// Prepares a release in the working tree, for the release workflow (.github/workflows/release.yml): the next version in
// orca-plugin.json, the Unreleased lines of CHANGELOG.md under it. Commits and tags nothing: the workflow does.
//
// Usage: node scripts/release/prepare.ts <auto|patch|minor|major> <summary> <notes file>
// Prints the version and the tag message, and gives them to the workflow as outputs.
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { BUMPS, cutChangelog, nextVersion, setVersion, tagMessage, unreleasedNotes, versionOf, type Bump } from './release.ts'

const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8' }).trim()

const [bump, summary, notesFile] = process.argv.slice(2) as [Bump, string, string]
if (!BUMPS.includes(bump) || !notesFile) {
  console.error('Usage: node scripts/release/prepare.ts <auto|patch|minor|major> <summary> <notes file>')
  process.exit(2)
}

const last = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*')
const manifest = readFileSync('orca-plugin.json', 'utf8')
if (`v${versionOf(manifest)}` !== last) throw new Error(`orca-plugin.json says ${versionOf(manifest)}, but the last tag is ${last}.`)

const subjects = git('log', `${last}..HEAD`, '--format=%s').split('\n').filter(Boolean)
const version = nextVersion(versionOf(manifest), subjects, bump)
const message = tagMessage(version, summary)
const changelog = readFileSync('CHANGELOG.md', 'utf8')
const notes = unreleasedNotes(changelog)

writeFileSync('CHANGELOG.md', cutChangelog(changelog, version, new Date().toISOString().slice(0, 10)))
writeFileSync('orca-plugin.json', setVersion(manifest, version))
writeFileSync(notesFile, `${notes}\n`)

console.log(`${last} -> v${version}, from ${subjects.length} commits\n${message}\n\n${notes}`)
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\ntag=v${version}\nmessage=${message}\n`)
