// The Gradle init script that gives a run's JVM options and program arguments (core/run-options.ts) to every task that
// starts a JVM, as IntelliJ does: `bootRun`, `run`, `test`, without a change to the build files. Gradle gets it with
// `-I` only when a run has such options, and reads them from a variable of the run's terminal. Written again at each
// start of the worker, so that a new version of the plugin brings its own.
import { writeFileSync } from 'node:fs'
import { GRADLE_OPTIONS_VAR } from '../core/run-options'
import { cacheDir, ensureDir } from './cache-dir'

export const INIT_SCRIPT = `// Written by the JVM Build Runner plugin of Orca, again at each start: changes to it are lost.
// Adds the JVM options and the program arguments of a run to the tasks that start a JVM, after what the build files set.
def raw = System.getenv('${GRADLE_OPTIONS_VAR}')
if (raw) {
  def options = new groovy.json.JsonSlurper().parseText(raw)
  gradle.afterProject { project ->
    project.tasks.withType(org.gradle.process.JavaForkOptions).configureEach { it.jvmArgs(options.jvm) }
    project.tasks.withType(JavaExec).configureEach { it.args(options.args) }
  }
}
`

/** Writes the script, once per start of the worker, and answers with its path. */
export const createInitScript = (): (() => string) => {
  let path: string | null = null
  return () => {
    if (path) return path
    const dir = `${cacheDir()}/gradle`
    ensureDir(dir)
    writeFileSync(`${dir}/run-options.gradle`, INIT_SCRIPT)
    return (path = `${dir}/run-options.gradle`)
  }
}
