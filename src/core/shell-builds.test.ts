import { assert, test } from 'orca/testing'
import { buildCallsOf } from './shell-builds'

test('the Gradle and Maven calls of a shell command, with their folder', () => {
  assert.deepEqual(buildCallsOf('./gradlew :orders:test --tests "*PriceTest"'), { calls: [{ tool: 'gradle', dir: null, args: [':orders:test', '--tests', '*PriceTest'] }], piped: false })
  assert.deepEqual(buildCallsOf('cd /w/shop && ./gradlew -q :orders:compileJava 2>&1 | grep -E "error|FAIL" | head -20'), {
    calls: [{ tool: 'gradle', dir: '/w/shop', args: ['-q', ':orders:compileJava'] }],
    piped: true
  })
  assert.deepEqual(buildCallsOf('cd shop; timeout 590 ./gradlew clean && ./gradlew build > out.txt'), {
    calls: [{ tool: 'gradle', dir: 'shop', args: ['clean'] }, { tool: 'gradle', dir: 'shop', args: ['build'] }],
    piped: true
  })
  assert.deepEqual(buildCallsOf('/w/shop/mvnw -B -pl orders -am verify'), { calls: [{ tool: 'maven', dir: '/w/shop', args: ['-B', '-pl', 'orders', '-am', 'verify'] }], piped: false })
  assert.deepEqual(buildCallsOf('Set-Location -LiteralPath C:\\w\\shop; .\\gradlew.bat test'), { calls: [{ tool: 'gradle', dir: 'C:\\w\\shop', args: ['test'] }], piped: false })
  assert.equal(buildCallsOf('mvn.cmd test')?.calls[0].tool, 'maven')
})

test('what the shell does more is left to it', () => {
  for (const command of [
    'BRANCH_NAME=x ./gradlew publish',
    './gradlew test && git status',
    'for p in a b; do ./gradlew $p:test; done',
    './gradlew "-Dkey=$VALUE" test',
    './gradlew test | python report.py',
    './gradlew -p other build',
    'mvn -f other/pom.xml verify',
    'mvn -Dmaven.repo.local=/tmp/m2 verify',
    'cd a b && ./gradlew test',
    'ls',
    ''
  ]) assert.equal(buildCallsOf(command), null, command)
})
