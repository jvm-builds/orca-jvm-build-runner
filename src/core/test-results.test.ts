import { assert, test } from 'orca/testing'
import { countsText, failuresText, hasTests, mergeResults, ownFrames, parseReport } from './test-results'

const TRACE = [
  'org.opentest4j.AssertionFailedError: expected: &lt;90&gt; but was: &lt;100&gt;',
  '\tat org.junit.jupiter.api.AssertionUtils.fail(AssertionUtils.java:151)',
  '\tat shop.orders.OrderService.total(OrderService.java:42)',
  '\tat shop.orders.OrderServiceTest.totalWithDiscount(OrderServiceTest.java:17)',
  '\tat java.base/java.lang.reflect.Method.invoke(Method.java:580)'
].join('\n')

const REPORT = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="shop.orders.OrderServiceTest" tests="4" skipped="1" failures="1" errors="1">
  <testcase name="total()" classname="shop.orders.OrderServiceTest" time="0.01"/>
  <testcase name="totalWithDiscount()" classname="shop.orders.OrderServiceTest" time="0.02">
    <failure message="expected: &lt;90&gt; but was: &lt;100&gt;" type="org.opentest4j.AssertionFailedError">${TRACE}</failure>
  </testcase>
  <testcase name="empty()" classname="shop.orders.OrderServiceTest"><skipped/></testcase>
  <testcase name="load()" classname="shop.orders.OrderServiceTest">
    <error type="java.lang.IllegalStateException"><![CDATA[java.lang.IllegalStateException: no stock
\tat shop.orders.Stock.load(Stock.java:8)]]></error>
  </testcase>
  <system-out><![CDATA[<testcase name="printed()"/>]]></system-out>
</testsuite>`

test('a report counts its tests, and keeps what failed with its message and stack', () => {
  const results = parseReport(REPORT)
  assert.deepEqual({ passed: results.passed, failed: results.failed, skipped: results.skipped }, { passed: 1, failed: 2, skipped: 1 })
  assert.equal(results.failures[0].name, 'totalWithDiscount()')
  assert.equal(results.failures[0].message, 'expected: <90> but was: <100>')
  assert.ok(results.failures[0].trace.includes('OrderService.java:42'))
  // No message: the first line of the stack says it.
  assert.equal(results.failures[1].message, 'java.lang.IllegalStateException: no stock')
  assert.equal(parseReport('<testcase name="a" classname="shop.A"><error message="too much" type="java.lang.IllegalStateException"/></testcase>').failures[0].message, 'IllegalStateException: too much')
})

test('the frames of a stack in the project, without JUnit or the JDK', () => {
  const { failures } = parseReport(REPORT)
  assert.deepEqual(ownFrames(failures[0].trace, 'shop.orders.OrderServiceTest'), [
    'at shop.orders.OrderService.total(OrderService.java:42)',
    'at shop.orders.OrderServiceTest.totalWithDiscount(OrderServiceTest.java:17)'
  ])
})

test('the reports of a run add up, and an agent reads the failed tests first', () => {
  const all = mergeResults([parseReport(REPORT), parseReport('<testsuite><testcase name="a" classname="shop.A"/></testsuite>')])
  assert.equal(countsText(all), '2 passed, 2 failed, 1 skipped')
  const text = failuresText(all)
  assert.ok(text.startsWith('Failed tests (2 passed, 2 failed, 1 skipped):\n- OrderServiceTest.totalWithDiscount()\n    expected: <90> but was: <100>'), text)
  assert.ok(text.includes('    at shop.orders.OrderService.total(OrderService.java:42)'))
  assert.ok(!text.includes('junit'))
  assert.equal(failuresText(parseReport('<testsuite><testcase name="a" classname="shop.A"/></testsuite>')), '')
})

test('at most 20 failed tests, each with 3 lines of message', () => {
  const many = Array.from({ length: 25 }, (_, i) => `<testcase name="t${i}" classname="shop.A"><failure message="line 1&#10;line 2&#10;line 3&#10;line 4"/></testcase>`)
  const text = failuresText(parseReport(`<testsuite>${many.join('')}</testsuite>`))
  assert.equal(text.match(/^- A\./gm)?.length, 20)
  assert.ok(text.endsWith('…and 5 more.'))
  assert.ok(!text.includes('line 4'))
})

test('a run that ran no test has nothing to show', () => {
  assert.equal(hasTests(undefined), false)
  assert.equal(hasTests({ passed: 0, failed: 0, skipped: 0 }), false)
  assert.equal(hasTests({ passed: 0, failed: 0, skipped: 2 }), true)
})
