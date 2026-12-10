// The logs of Gradle's daemons. Read only, and only on request: a file that grew is read from where the last
// look at it ended. Nothing is saved; only the time, the folder and who started a build are kept in memory.
import { readdirSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { readBuilds, type Build, type OpenBuild } from '../core/build-log'

/** Read at once; other requests are answered in between. */
const CHUNK = 4 * 1024 * 1024

const NEWLINE = 10

type Log = { read: number; open: OpenBuild | null; builds: Build[] }

const logFolder = (): string => `${(process.env.GRADLE_USER_HOME || `${homedir()}/.gradle`).replace(/\\/g, '/')}/daemon`

const namesIn = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true }).map((entry) => entry.name)
  } catch {
    // No Gradle, or not a folder.
    return []
  }
}

export const createBuildLogs = () => {
  const logs = new Map<string, Log>()
  /** Builds that ended before this were dropped. */
  let kept = Infinity

  /** Reads what was added to a log. A last line still being written is left for the next time. */
  const follow = async (file: string, size: number, log: Log): Promise<void> => {
    if (log.read >= size) return
    const handle = await open(file, 'r')
    try {
      const buffer = new Uint8Array(Math.min(CHUNK, size - log.read))
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, log.read)
        // A line longer than a chunk is the output of some build: its pieces hold nothing to find.
        const end = buffer.subarray(0, bytesRead).lastIndexOf(NEWLINE) + 1 || (bytesRead === CHUNK ? bytesRead : 0)
        if (end === 0) return
        const found = readBuilds(new TextDecoder().decode(buffer.subarray(0, end)), log.open)
        log.read += end
        log.open = found.open
        log.builds.push(...found.builds)
      }
    } finally {
      await handle.close()
    }
  }

  const readAll = async (since: number): Promise<Build[]> => {
    // A longer period than last time: the dropped builds are needed again.
    if (since < kept) logs.clear()
    kept = since
    const root = logFolder()
    const seen = new Set<string>()
    for (const version of namesIn(root)) {
      for (const name of namesIn(`${root}/${version}`)) {
        if (!name.endsWith('.out.log')) continue
        const file = `${root}/${version}/${name}`
        try {
          const { mtimeMs, size } = statSync(file)
          if (mtimeMs < since) continue
          seen.add(file)
          const known = logs.get(file)
          const log = known && known.read <= size ? known : { read: 0, open: null, builds: [] }
          logs.set(file, log)
          await follow(file, size, log)
          log.builds = log.builds.filter((build) => build.to > since)
        } catch {
          // Deleted by Gradle meanwhile, or not readable: the others still count.
        }
      }
    }
    for (const file of [...logs.keys()]) if (!seen.has(file)) logs.delete(file)
    return [...logs.values()].flatMap((log) => log.builds)
  }

  let last: Promise<unknown> = Promise.resolve()
  return {
    /** The builds that ended after `since`. One look at a time, as each goes on where the last one ended. */
    read: (since: number): Promise<Build[]> => {
      const next = last.then(() => readAll(since))
      last = next.catch(() => {})
      return next
    }
  }
}
