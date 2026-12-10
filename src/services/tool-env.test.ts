import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { assert, test } from 'orca/testing'
import { isWindows } from '../core/tool-run'
import { ensureDir } from './cache-dir'
import { readLines, toolEnv } from './tool-env'

/** Asks a shell whose own files, those of bash and zsh, hold these lines. */
const withProfile = async (...lines: string[]) => {
  const { HOME } = process.env
  const home = `${tmpdir().replace(/\\/g, '/')}/jvm-build-runner-home-${Date.now().toString(36)}`
  ensureDir(home)
  for (const file of ['.bash_profile', '.zprofile']) writeFileSync(`${home}/${file}`, `${lines.join('\n')}\n`)
  process.env.HOME = home
  const logs: string[] = []
  try {
    return { ...(await toolEnv('posix', (message) => logs.push(message))), logs }
  } finally {
    if (HOME === undefined) delete process.env.HOME
    else process.env.HOME = HOME
    rmSync(home, { recursive: true, force: true })
  }
}

test('Gradle and Maven get the variables of the shell, with what the person set in its files', async () => {
  const { variables, from, logs } = await withProfile('echo "Welcome é"', 'export PATH="$HOME/jdk é/bin:$PATH"', 'export ACME_OPTS="-Dnote=two words"')
  const dirs = variables.PATH?.split(isWindows() ? ';' : ':').map((dir) => dir.replace(/\\/g, '/')) ?? []
  assert.ok(dirs.some((dir) => dir.endsWith('/jdk é/bin')), variables.PATH)
  assert.deepEqual([variables.ACME_OPTS, variables.ORCA_SHELL_PATH_PROBE, logs], ['-Dnote=two words', undefined, []])
  if (isWindows()) assert.equal(from, 'Git Bash')
})

test('a shell that gives no answer: the log says so, and they get what there is', async () => {
  const { from, logs } = await withProfile('exit 3')
  assert.equal(from, isWindows() ? 'Windows' : 'Orca')
  assert.match(logs.join('\n'), /did not give its variables: Error: it ended without an answer/)
})

test('on Windows they also get the variables that Orca leaves out', async () => {
  if (!isWindows()) return
  const { OS, USERPROFILE } = process.env
  process.env.ACME_JDKS = 'C:\\jdks é'
  process.env.ACME_HOME = '%ACME_JDKS%\\21'
  // Every Windows has it.
  delete process.env.OS
  try {
    for (const { variables, from } of [await withProfile(), await withProfile('exit 3'), await toolEnv('powershell', () => undefined)]) {
      assert.deepEqual([from, variables.OS, variables.USERPROFILE], [from, 'Windows_NT', USERPROFILE])
      assert.equal(variables.ACME_HOME, 'C:\\jdks é\\21', 'a variable can be made of others')
    }
  } finally {
    if (OS !== undefined) process.env.OS = OS
    delete process.env.ACME_JDKS
    delete process.env.ACME_HOME
  }
})

test('reads what env prints: values of several lines, and functions', () => {
  const printed = ['PATH=/opt/jdk/bin:/usr/bin', 'BASH_FUNC_which%%=() {  ( alias;', ' eval x=1 ) | tool "$@"', '}', 'EMPTY=', 'NOTE=a=b', 'and more', '']
  assert.deepEqual(readLines(printed.join('\n')), {
    PATH: '/opt/jdk/bin:/usr/bin',
    'BASH_FUNC_which%%': '() {  ( alias;\n eval x=1 ) | tool "$@"\n}',
    EMPTY: '',
    NOTE: 'a=b\nand more'
  })
})
