import { assert, test } from 'orca/testing'
import { cleanOptions, GRADLE_OPTIONS_VAR, hasOptions, optionsText, parseEnv, runSetup, splitWords } from './run-options'

const INIT = '/cache/gradle/run-options.gradle'
const context = { initScript: () => INIT }

test('environment variables: one NAME=value a line, the value may hold = and spaces', () => {
  assert.deepEqual(parseEnv('DB_URL=jdbc:postgresql://localhost/shop?a=b\n\n  JAVA_HOME = C:\\Java\\jdk 21 \r\nEMPTY='), [
    { name: 'DB_URL', value: 'jdbc:postgresql://localhost/shop?a=b' },
    { name: 'JAVA_HOME', value: 'C:\\Java\\jdk 21' },
    { name: 'EMPTY', value: '' }
  ])
  assert.throws(() => parseEnv('no value'), /NAME=value/)
  assert.throws(() => parseEnv('1A=x'), /NAME=value/)
  assert.throws(() => parseEnv('A-B=x'), /NAME=value/)
})

test('cleaned options: profiles joined by commas, the last of a name wins, one line each', () => {
  assert.deepEqual(cleanOptions({ env: [{ name: 'A', value: ' 1 ' }, { name: 'B', value: '2' }, { name: 'A', value: '3' }], profiles: ' dev  local, test ', jvm: ' -Xmx1g ', args: '' }), {
    env: [{ name: 'A', value: '3' }, { name: 'B', value: '2' }],
    profiles: 'dev,local,test',
    jvm: '-Xmx1g',
    args: ''
  })
  assert.throws(() => cleanOptions({ jvm: '-Xmx1g\n-Xms1g' }), /one line/)
  assert.throws(() => cleanOptions({ env: [{ name: 'A', value: 'x\ny' }] }), /one line/)
  assert.throws(() => cleanOptions({ env: [{ name: 'A;rm', value: 'x' }] }), /cannot be the name/)
  assert.throws(() => cleanOptions({ args: 'x'.repeat(2001) }), /at most 2000/)
  assert.equal(hasOptions(cleanOptions({})), false)
  assert.equal(hasOptions({ profiles: 'dev' }), true)
})

test('the tooltip gives the values', () => {
  assert.deepEqual(optionsText({ env: [{ name: 'A', value: '1' }, { name: 'B', value: '' }], jvm: '-Xmx1g' }), ['Environment: A=1 B=', 'JVM options: -Xmx1g'])
  assert.deepEqual(optionsText(undefined), [])
})

test('words: quotes keep spaces and go away', () => {
  assert.deepEqual(splitWords(` -Xmx1g  -Dname="a b" '-Dq=it''s' "" x`), ['-Xmx1g', '-Dname=a b', '-Dq=its', '', 'x'])
  assert.deepEqual(splitWords('  '), [])
})

test('Gradle: variables in the terminal, JVM options and arguments through the init script', () => {
  assert.deepEqual(runSetup({ env: [{ name: 'DB_URL', value: 'x' }], profiles: 'dev,local' }, 'gradle', context), {
    env: [['DB_URL', 'x'], ['SPRING_PROFILES_ACTIVE', 'dev,local']],
    args: []
  })
  assert.deepEqual(runSetup({ jvm: '-Xmx1g -Dname="a b"', args: '--port=1' }, 'gradle', context), {
    env: [[GRADLE_OPTIONS_VAR, '{"jvm":["-Xmx1g","-Dname=a b"],"args":["--port=1"]}']],
    args: ['-I', INIT]
  })
  assert.deepEqual(runSetup(undefined, 'gradle', context), { env: [], args: [] })
})

test('Maven: properties that keep what the poms give argLine, else JAVA_TOOL_OPTIONS', () => {
  const options = { jvm: '-Xmx1g', args: '--port=1' }
  assert.deepEqual(runSetup(options, 'maven', { ...context, maven: { kind: 'argLine', argLine: '@{jacoco} -Dpom=1' } }), {
    env: [],
    args: ['-Dspring-boot.run.jvmArguments=-Xmx1g', '-DargLine=@{jacoco} -Dpom=1 -Xmx1g', '-Dspring-boot.run.arguments=--port=1', '-Dexec.args=--port=1']
  })
  assert.deepEqual(runSetup({ jvm: '-Xmx1g' }, 'maven', { ...context, maven: { kind: 'argLine', argLine: '' } }).args, ['-Dspring-boot.run.jvmArguments=-Xmx1g', '-DargLine=-Xmx1g'])
  const blocked = { ...context, maven: { kind: 'tool-options' as const, why: 'JaCoCo puts its agent in argLine' } }
  assert.deepEqual(runSetup(options, 'maven', blocked), { env: [['JAVA_TOOL_OPTIONS', '-Xmx1g']], args: ['-Dspring-boot.run.arguments=--port=1', '-Dexec.args=--port=1'] })
  // The person's own JAVA_TOOL_OPTIONS come first.
  assert.deepEqual(runSetup({ ...options, env: [{ name: 'JAVA_TOOL_OPTIONS', value: '-Da=1' }, { name: 'B', value: '2' }] }, 'maven', blocked).env, [['JAVA_TOOL_OPTIONS', '-Da=1 -Xmx1g'], ['B', '2']])
})

test('a script gets the variables and the profiles alone', () => {
  assert.deepEqual(runSetup({ env: [{ name: 'A', value: '1' }], profiles: 'dev', jvm: '-Xmx1g', args: 'x' }, 'shell', context), { env: [['A', '1'], ['SPRING_PROFILES_ACTIVE', 'dev']], args: [] })
})
