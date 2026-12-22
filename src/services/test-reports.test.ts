import { assert, test } from 'orca/testing'
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { reportFiles, testResultsOf } from './test-reports'

const ROOT = `${tmpdir().replace(/\\/g, '/')}/orca-jvm-test-reports-${Date.now().toString(36)}`

const report = (path: string, cases: string, at?: number): void => {
  mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true })
  writeFileSync(path, `<testsuite>${cases}</testsuite>`)
  if (at !== undefined) utimesSync(path, new Date(at), new Date(at))
}

test("the reports a run wrote, Gradle's and Maven's, not older ones", () => {
  try {
    const since = Date.now() - 1000
    report(`${ROOT}/gradle/orders/build/test-results/test/TEST-shop.A.xml`, '<testcase name="a" classname="shop.A"/>')
    report(`${ROOT}/gradle/stock/build/test-results/test/TEST-shop.B.xml`, '<testcase name="b" classname="shop.B"><failure message="no"/></testcase>')
    report(`${ROOT}/gradle/stock/build/test-results/test/TEST-shop.Old.xml`, '<testcase name="old" classname="shop.Old"/>', since - 60_000)
    report(`${ROOT}/gradle/stock/build/test-results/test/binary/results.bin`, '')
    report(`${ROOT}/gradle/stock/build/tmp/TEST-shop.Tmp.xml`, '<testcase name="tmp" classname="shop.Tmp"/>')
    report(`${ROOT}/maven/target/surefire-reports/TEST-shop.C.xml`, '<testcase name="c" classname="shop.C"/>')
    report(`${ROOT}/maven/target/failsafe-reports/TEST-shop.D.xml`, '<testcase name="d" classname="shop.D"><skipped/></testcase>')

    assert.equal(reportFiles(`${ROOT}/gradle`, since).length, 2)
    const gradle = testResultsOf({ tool: 'gradle', target: { buildId: `gradle:${ROOT}/gradle`, module: '' }, startedAt: since })
    assert.deepEqual(gradle && { passed: gradle.passed, failed: gradle.failed, skipped: gradle.skipped }, { passed: 1, failed: 1, skipped: 0 })
    const maven = testResultsOf({ tool: 'maven', target: { buildId: `maven:${ROOT}/maven`, module: '' }, startedAt: since })
    assert.deepEqual(maven && { passed: maven.passed, failed: maven.failed, skipped: maven.skipped }, { passed: 1, failed: 0, skipped: 1 })

    // Up to date: nothing was written since it started.
    assert.equal(testResultsOf({ tool: 'gradle', target: { buildId: `gradle:${ROOT}/gradle`, module: '' }, startedAt: Date.now() + 60_000 }), null)
    assert.equal(testResultsOf({ tool: 'shell', target: { buildId: `shell:${ROOT}`, module: '' }, startedAt: since }), null)
  } finally {
    rmSync(ROOT, { force: true, recursive: true })
  }
})
