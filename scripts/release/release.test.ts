import { assert, test } from 'orca/testing'
import { cutChangelog, nextVersion, setVersion, tagMessage, unreleasedNotes, versionOf } from './release.ts'

test('auto: a feat makes a minor release, anything else a patch; a major one is only asked for', () => {
  assert.equal(nextVersion('0.10.1', ['fix: x', 'feat: run options'], 'auto'), '0.11.0')
  assert.equal(nextVersion('0.10.1', ['feat(panel): x'], 'auto'), '0.11.0')
  assert.equal(nextVersion('0.10.1', ['feat!: rename'], 'auto'), '0.11.0')
  assert.equal(nextVersion('0.10.1', ['fix: x', 'docs: y', 'chore: z'], 'auto'), '0.10.2')
  assert.equal(nextVersion('0.10.1', ['docs: a feature of the README'], 'auto'), '0.10.2')
  assert.equal(nextVersion('0.10.1', ['feat: x'], 'patch'), '0.10.2')
  assert.equal(nextVersion('0.10.1', ['fix: x'], 'minor'), '0.11.0')
  assert.equal(nextVersion('0.10.1', ['fix: x'], 'major'), '1.0.0')
  assert.throws(() => nextVersion('0.10.1', [], 'auto'), /Nothing to release/)
  assert.throws(() => nextVersion('v0.10', ['fix: x'], 'auto'), /not a version/)
})

const CHANGELOG = `# Changelog

Intro.

## Unreleased

- Run options on every row.
- Scripts get variables.

## 0.10.1 (2026-12-18)

- Colours.
`

test('the Unreleased lines move under the new version, and Unreleased stays, empty', () => {
  assert.equal(unreleasedNotes(CHANGELOG), '- Run options on every row.\n- Scripts get variables.')
  const cut = cutChangelog(CHANGELOG, '0.11.0', '2026-12-21')
  assert.equal(
    cut,
    `# Changelog

Intro.

## Unreleased

## 0.11.0 (2026-12-21)

- Run options on every row.
- Scripts get variables.

## 0.10.1 (2026-12-18)

- Colours.
`
  )
  assert.equal(unreleasedNotes(cut), '')
  assert.throws(() => cutChangelog(cut, '0.11.1', '2026-12-22'), /Unreleased section of CHANGELOG.md is empty/)
  assert.throws(() => unreleasedNotes('# Changelog\n'), /no "## Unreleased"/)
  // The first release of all.
  assert.equal(cutChangelog('# Changelog\n\n## Unreleased\n\n- First.\n', '0.1.0', '2026-12-10'), '# Changelog\n\n## Unreleased\n\n## 0.1.0 (2026-12-10)\n\n- First.\n')
})

test('the manifest gets the version, with its formatting', () => {
  const manifest = '{\n  "id": "runner",\n  "version": "0.10.1",\n  "name": "JVM Build Runner"\n}\n'
  assert.equal(versionOf(manifest), '0.10.1')
  assert.equal(setVersion(manifest, '0.11.0'), '{\n  "id": "runner",\n  "version": "0.11.0",\n  "name": "JVM Build Runner"\n}\n')
  assert.throws(() => setVersion('{}', '1.0.0'), /no "version"/)
})

test('the tag message names the plugin, the version and what changed', () => {
  assert.equal(tagMessage('0.11.0', ' run options '), 'JVM Build Runner 0.11.0: run options')
  assert.throws(() => tagMessage('0.11.0', ' '), /summary/)
  assert.throws(() => tagMessage('0.11.0', 'a\nb'), /one line/)
  assert.throws(() => tagMessage('0.11.0', 'JVM Build Runner 0.11.0: x'), /summary alone/)
})
