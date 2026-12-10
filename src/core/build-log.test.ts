import { assert, test } from 'orca/testing'
import { readBuilds } from './build-log'

const server = 'org.gradle.launcher.daemon.server'
const start = (time: string, dir: string) => `2026-12-10T${time}.000+0100 [INFO] [${server}.DefaultIncomingConnectionHandler] Received command: Build{id=1a2b-3c, currentDir=${dir}}.`
const variables = (time: string, names: string) => `2026-12-10T${time}.100+0100 [DEBUG] [${server}.exec.EstablishBuildEnvironment] Configuring env variables: [${names}]`
const cancel = (time: string) => `2026-12-10T${time}.000+0100 [DEBUG] [${server}.DaemonStateCoordinator] Cancel: daemon is busy, sleeping until state changes.`
const end = (time: string) => `2026-12-10T${time}.500+0100 [DEBUG] [${server}.exec.ExecuteBuild] The daemon has finished executing the build.`
const at = (time: string) => Date.parse(`2026-12-10T${time}+01:00`)

const read = (...lines: string[]) => readBuilds(lines.map((line) => `${line}\n`).join(''), null)

test('a build is the time between its start and its end', () => {
  const { builds, open } = read(
    start('09:00:00', 'C:\\ws\\fix {1}\\ShopServer'),
    variables('09:00:00', 'PATH, TERM_PROGRAM'),
    'BUILD SUCCESSFUL in 1m 5s',
    `${end('09:01:05')}\r`,
    start('09:02:00', '/ws/fix/web/'),
    variables('09:02:00', 'CLAUDECODE, PATH'),
    end('09:02:10')
  )
  assert.deepEqual(builds, [
    { dir: 'C:/ws/fix {1}/ShopServer', from: at('09:00:00.000'), to: at('09:01:05.500'), claude: false },
    { dir: '/ws/fix/web', from: at('09:02:00.000'), to: at('09:02:10.500'), claude: true }
  ])
  assert.equal(open, null)
})

test('cancelled builds, task listings of the plugin and builds without an end are left out', () => {
  const { builds } = read(
    start('09:00:00', '/ws/server'), variables('09:00:00', 'PATH'), cancel('11:00:00'), end('11:00:01'),
    start('12:00:00', '/ws/listing'), variables('12:00:00', 'PATH, ELECTRON_RUN_AS_NODE'), end('12:00:20'),
    start('13:00:00', '/ws/killed'), variables('13:00:00', 'PATH'),
    start('14:00:00', '/ws/good'), variables('14:00:00', 'NOT_CLAUDECODE, CLAUDECODE_X'), end('14:00:20')
  )
  assert.deepEqual(builds.map(({ dir, claude }) => [dir, claude]), [['/ws/good', false]])
})

test('a log is read in pieces', () => {
  const first = read(start('09:00:00', '/ws/fix'), variables('09:00:00', 'CLAUDECODE'))
  assert.deepEqual(first.builds, [])
  const second = readBuilds(`some output\n${end('09:00:30')}\n`, first.open)
  assert.deepEqual(second.builds.map(({ dir, claude, from, to }) => [dir, claude, to - from]), [['/ws/fix', true, 30_500]])
})

test('what a build prints is not taken for a line of Gradle', () => {
  const { builds, open } = read('Received command: Build{id=1, currentDir=/ws/fake}.', `the log said: ${start('09:00:00', '/ws/fake')}`, 'The daemon has finished executing the build.')
  assert.deepEqual([builds, open], [[], null])
})
