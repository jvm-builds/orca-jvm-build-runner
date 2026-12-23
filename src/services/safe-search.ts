// Searches with a regular expression that an agent wrote. Some take hours on one line, such as (a+)+$, and nothing else
// runs in the worker meanwhile: Node's vm stops it after a moment, in the middle of a line too.
import { runInNewContext } from 'node:vm'
import type { PatternSearch } from '../core/run-report'

const MAX_MS = 500

export const searchPattern: PatternSearch = (lines, pattern) => {
  try {
    new RegExp(pattern, 'i')
  } catch {
    return 'invalid'
  }
  try {
    // Text in, text out: nothing of the worker is given to it.
    const found = runInNewContext(`{ const one = new RegExp(pattern, 'i'); JSON.parse(lines).map((line) => (one.test(line) ? '1' : '0')).join('') }`, { pattern, lines: JSON.stringify(lines) }, { timeout: MAX_MS })
    return [...String(found)].map((one) => one === '1')
  } catch {
    return 'slow'
  }
}