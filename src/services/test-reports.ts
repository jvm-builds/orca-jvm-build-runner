// Finds the JUnit XML reports a run wrote, under its build: Gradle's build/test-results, Maven's target/surefire-reports
// and target/failsafe-reports. Only those modified since the run started count, whatever its task: nothing depends on
// a task's name. What they hold is read for the run's answer and count, never saved or logged.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from '../core/folders'
import { mergeResults, parseReport, type TestResults } from '../core/test-results'
import type { RunEntry } from '../core/types'

/** Folders a build's modules never are in. */
const SKIPPED = new Set(['.git', '.gradle', '.idea', '.orca', '.mvn', 'node_modules', 'src', 'out', 'bin'])

/** Where each tool writes, inside the folder it builds in. */
const REPORTS: Record<string, readonly string[]> = { build: ['test-results'], target: ['surefire-reports', 'failsafe-reports'] }

/** A huge folder tree is not worth a count. */
const MAX_FOLDERS = 5000
const MAX_DEPTH = 10

const entries = (path: string) => {
  try {
    return readdirSync(path, { withFileTypes: true })
  } catch {
    return []
  }
}

/** The report files under `root` modified at `since` or later. */
export const reportFiles = (root: string, since: number): string[] => {
  const found: string[] = []
  let folders = 0
  const reports = (path: string, depth: number): void => {
    for (const entry of entries(path)) {
      const inside = join(path, entry.name)
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH) reports(inside, depth + 1)
      } else if (/^TEST-.+\.xml$/.test(entry.name)) {
        try {
          if (statSync(inside).mtimeMs >= since) found.push(inside)
        } catch {
          // Deleted meanwhile, by the next run.
        }
      }
    }
  }
  const walk = (path: string, depth: number): void => {
    if (++folders > MAX_FOLDERS || depth > MAX_DEPTH) return
    for (const entry of entries(path)) {
      if (!entry.isDirectory() || SKIPPED.has(entry.name)) continue
      const inside = join(path, entry.name)
      const kinds = REPORTS[entry.name]
      if (kinds) for (const kind of kinds) reports(join(inside, kind), 0)
      else walk(inside, depth + 1)
    }
  }
  walk(root, 0)
  return found
}

const folderOf = (run: Pick<RunEntry, 'target'>): string => run.target.buildId.slice(run.target.buildId.indexOf(':') + 1)

/** What the tests of a run gave, or null when it wrote no report: a run that ran no tests, or a script. */
export const testResultsOf = (run: Pick<RunEntry, 'tool' | 'target' | 'startedAt'>): TestResults | null => {
  if (run.tool === 'shell') return null
  const files = reportFiles(folderOf(run), run.startedAt)
  if (files.length === 0) return null
  const all: TestResults[] = []
  for (const file of files) {
    try {
      all.push(parseReport(readFileSync(file, 'utf8')))
    } catch {
      // Being written, or gone: the others still count.
    }
  }
  return all.length > 0 ? mergeResults(all) : null
}

/** How many ended runs keep what their reports said, in memory. */
const MAX_KEPT = 20

/**
 * The same, read once for a run that ended: its answers ask for it again and again, and the next run of the build writes
 * reports of its own.
 */
export const createTestReports = () => {
  const kept = new Map<string, TestResults | null>()
  return {
    of: (run: RunEntry): TestResults | null => {
      if (kept.has(run.id)) return kept.get(run.id)!
      const results = testResultsOf(run)
      if (run.exitCode !== undefined) {
        kept.set(run.id, results)
        if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!)
      }
      return results
    }
  }
}
