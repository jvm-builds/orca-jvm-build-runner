// What the tests of a run gave, read from the JUnit XML reports that Gradle and Maven write
// (services/test-reports.ts finds them). Pure logic. Messages and stacks can hold secrets: never saved or logged.
import { decode } from './xml'

/** One test that failed: an assertion (`<failure>`) or an exception (`<error>`). */
export type TestFailure = { className: string; name: string; message: string; trace: string }

export type TestCounts = { passed: number; failed: number; skipped: number }

export type TestResults = TestCounts & { failures: TestFailure[] }

const MAX_FAILURES = 20
const MAX_MESSAGE_LINES = 3
const MAX_FRAMES = 5

/** CDATA is kept as it is; the rest has its entities decoded. */
const unescape = (text: string): string => text.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/).map((part) => (part.startsWith('<![CDATA[') ? part.slice(9, -3) : decode(part))).join('')

const attribute = (tag: string, name: string): string => {
  const found = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag)
  return found ? unescape(found[2] ?? found[3] ?? '') : ''
}

export const NO_TESTS: TestResults = { passed: 0, failed: 0, skipped: 0, failures: [] }

/** The test cases of one report: `TEST-<class>.xml`, as Gradle and Maven's Surefire and Failsafe write it. */
export const parseReport = (xml: string): TestResults => {
  const results: TestResults = { passed: 0, failed: 0, skipped: 0, failures: [] }
  // Output the tests printed can hold anything: it goes first.
  const cases = xml.replace(/<system-(out|err)>[\s\S]*?<\/system-\1>/g, '')
  for (const found of cases.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const [, attributes, , body = ''] = found
    const problem = /<(failure|error)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/.exec(body)
    if (problem) {
      results.failed++
      const trace = unescape(problem[4] ?? '').trim()
      const type = attribute(problem[2], 'type')
      const said = attribute(problem[2], 'message')
      // An exception says what it is; an assertion's message is enough.
      const message = !said ? trace.split('\n')[0] || type : problem[1] === 'error' && type ? `${type.split('.').pop()}: ${said}` : said
      results.failures.push({ className: attribute(attributes, 'classname'), name: attribute(attributes, 'name'), message, trace })
    } else if (/<skipped\b/.test(body)) results.skipped++
    else results.passed++
  }
  return results
}

export const mergeResults = (all: readonly TestResults[]): TestResults => ({
  passed: all.reduce((sum, one) => sum + one.passed, 0),
  failed: all.reduce((sum, one) => sum + one.failed, 0),
  skipped: all.reduce((sum, one) => sum + one.skipped, 0),
  failures: all.flatMap((one) => one.failures)
})

export const countsOf = ({ passed, failed, skipped }: TestCounts): TestCounts => ({ passed, failed, skipped })

/** Whether there is anything to show: a run that ran no test shows nothing. */
export const hasTests = (counts: TestCounts | undefined): counts is TestCounts => !!counts && counts.passed + counts.failed + counts.skipped > 0

/** "214 passed, 2 failed, 3 skipped": the parts that are not 0. */
export const countsText = ({ passed, failed, skipped }: TestCounts): string =>
  [passed && `${passed} passed`, failed && `${failed} failed`, skipped && `${skipped} skipped`].filter(Boolean).join(', ')

/** The package a test belongs to, cut to its first two parts (`shop.orders`): what the project's own code shares. */
const ownPackage = (className: string): string => className.split('.').slice(0, -1).slice(0, 2).join('.')

/** The lines of a stack that are in the project's code, not in JUnit, Gradle, Maven or the JDK. */
export const ownFrames = (trace: string, className: string): string[] => {
  const own = ownPackage(className)
  const frames = trace.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('at '))
  return frames.filter((line) => (own ? line.startsWith(`at ${own}.`) : true)).slice(0, MAX_FRAMES)
}

const failureText = ({ className, name, message, trace }: TestFailure): string => {
  const simple = className.split('.').pop() || className
  const lines = message.split('\n').map((line) => line.trimEnd()).filter(Boolean)
  const cut = lines.length > MAX_MESSAGE_LINES ? [...lines.slice(0, MAX_MESSAGE_LINES), '…'] : lines
  const frames = ownFrames(trace, className)
  return [`- ${simple}.${name}`, ...cut.map((line) => `    ${line}`), ...frames.map((frame) => `    ${frame}`)].join('\n')
}

/** What an agent is told of the failed tests: at most 20, each with its message and where in the code. */
export const failuresText = (results: TestResults): string => {
  if (results.failures.length === 0) return ''
  const shown = results.failures.slice(0, MAX_FAILURES).map(failureText).join('\n')
  const more = results.failures.length - MAX_FAILURES
  return `Failed tests (${countsText(results)}):\n${shown}${more > 0 ? `\n…and ${more} more.` : ''}`
}
