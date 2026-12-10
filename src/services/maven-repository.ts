// Maven's local repository: what it downloaded on this machine, poms and plugins among it. Only read.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { readPlugin, readPom, type PluginGoals, type Pom, type Repository } from '../core/maven'
import { readFromJar } from './jar'

const readText = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

const foldersIn = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => one.name)
  } catch {
    return []
  }
}

/** Names become folders: one that could lead out of them is none. */
const isName = (text: string): boolean => /^\w[\w.-]*$/.test(text)

/** Reads a file once, and again when it changed. Null when there is none. */
const remembered = <T>(read: (file: string) => T | null): ((file: string) => T | null) => {
  const known = new Map<string, { changedAt: number; value: T | null }>()
  return (file) => {
    let changedAt: number
    try {
      changedAt = statSync(file).mtimeMs
    } catch {
      return null
    }
    let entry = known.get(file)
    if (entry?.changedAt !== changedAt) known.set(file, (entry = { changedAt, value: read(file) }))
    return entry?.value ?? null
  }
}

/** The folder named in Maven's settings. Nothing else is taken from that file: it can hold passwords. */
const folderInSettings = (text: string): string | null => {
  const named = /<localRepository>([^<]+)<\/localRepository>/.exec(text.replace(/<!--[\s\S]*?-->/g, ''))?.[1].trim()
  const path = named?.replace(/\$\{(?:(user\.home)|env\.(\w+))\}/g, (whole, home: string, name: string) => (home ? homedir() : (process.env[name] ?? whole)))
  return path && !path.includes('${') ? path : null
}

export type MavenRepositories = ReturnType<typeof createMavenRepositories>

/** Keeps what it read for as long as the worker lives: a plugin's description can be half a megabyte. */
export const createMavenRepositories = () => {
  const settings = remembered((file) => folderInSettings(readText(file) ?? ''))
  const poms = remembered<Pom>((file) => readPom(readText(file) ?? ''))
  const plugins = remembered<PluginGoals>((jar) => {
    const text = readFromJar(jar, 'META-INF/maven/plugin.xml')
    return text === null ? null : readPlugin(text)
  })

  /** The folder the extra arguments name, else the one in Maven's settings file (theirs or the usual one), else Maven's own. */
  const folderOf = (extraArgs: readonly string[]): string => {
    const given = extraArgs.flatMap((word) => /^-Dmaven\.repo\.local=(.+)$/.exec(word)?.[1] ?? []).pop()
    const file = extraArgs.filter((_, i) => ['-s', '--settings'].includes(extraArgs[i - 1])).pop()
    return (given ?? settings(file ?? `${homedir()}/.m2/settings.xml`) ?? `${homedir()}/.m2/repository`).replace(/\\/g, '/').replace(/\/+$/, '')
  }

  /** The repository Maven uses with these arguments, and its folder. */
  return (extraArgs: readonly string[]): Repository & { folder: string } => {
    const folder = folderOf(extraArgs)
    /** The folder of an artifact; null for a name that is none, such as a property nobody sets. */
    const dirOf = (groupId: string, artifactId: string): string | null =>
      [groupId, artifactId].every(isName) ? `${folder}/${groupId.replace(/\./g, '/')}/${artifactId}` : null
    return {
      folder,
      pom: (groupId, artifactId, version) => {
        const dir = dirOf(groupId, artifactId)
        return dir && isName(version) ? poms(`${dir}/${version}/${artifactId}-${version}.pom`) : null
      },
      plugin: (groupId, artifactId, version) => {
        const dir = dirOf(groupId, artifactId)
        if (!dir) return null
        const goalsOf = (one: string): PluginGoals | null => plugins(`${dir}/${one}/${artifactId}-${one}.jar`)
        const exact = isName(version) ? goalsOf(version) : null
        if (exact) return exact
        // Poms often leave the version out, and Maven takes the newest.
        for (const one of foldersIn(dir).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))) {
          const goals = goalsOf(one)
          if (goals) return goals
        }
        return null
      }
    }
  }
}
