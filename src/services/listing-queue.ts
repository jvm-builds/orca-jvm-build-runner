// Which Gradle builds are asked for their tasks, and when: one at a time, so that a workspace with many builds does not
// start many Gradle daemons at once. What the person asked for goes first and at once; what loads by itself waits
// until the build files are still, as a branch switch or a series of edits should ask only once.

type Entry = { id: string; asked: boolean }

type Options = {
  /** Asks Gradle about a build; never rejects. `asked`: the person did, so it happens whatever the settings say. */
  run: (id: string, asked: boolean) => Promise<void>
  /** How long (ms) until the files of a build are still. */
  quietIn: (id: string) => number
  /** A build got its answer, or its turn after a wait. */
  changed: (id: string) => void
}

export type ListingQueue = ReturnType<typeof createListingQueue>

export const createListingQueue = ({ run, quietIn, changed }: Options) => {
  let waiting: Entry[] = []
  let running: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  /** Starts the next build, if one can. */
  const next = (): void => {
    clearTimeout(timer)
    if (running !== null || waiting.length === 0) return
    const waits = waiting.map((entry) => (entry.asked ? 0 : quietIn(entry.id)))
    const first = waits.findIndex((wait) => wait <= 0)
    if (first < 0) {
      timer = setTimeout(() => {
        next()
        if (running !== null) changed(running)
      }, Math.min(...waits))
      return
    }
    const [{ id, asked }] = waiting.splice(first, 1)
    running = id
    void run(id, asked).finally(() => {
      running = null
      next()
      changed(id)
    })
  }

  return {
    stateOf: (id: string): 'loading' | 'waiting' | null => (running === id ? 'loading' : waiting.some((entry) => entry.id === id) ? 'waiting' : null),
    /** Adds builds, but for those already in line or being asked. One that waits moves ahead once the person asks for it. */
    add: (ids: readonly string[], asked: boolean): void => {
      const added = [...new Set(ids)].filter((id) => id !== running && !waiting.some((entry) => entry.id === id && (entry.asked || !asked)))
      const others = waiting.filter((entry) => !added.includes(entry.id))
      const entries = added.map((id) => ({ id, asked }))
      waiting = asked ? [...others.filter((entry) => entry.asked), ...entries, ...others.filter((entry) => !entry.asked)] : [...others, ...entries]
      next()
    },
    /** Takes out the builds that wait to load by themselves, but for those `keep` says. */
    drop: (keep: (id: string) => boolean): void => {
      waiting = waiting.filter((entry) => entry.asked || keep(entry.id))
      next()
    },
    close: (): void => {
      waiting = []
      clearTimeout(timer)
    }
  }
}
