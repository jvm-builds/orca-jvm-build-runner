// Reads builds out of the logs Gradle's daemon keeps in ~/.gradle/daemon. The format is Gradle's own business:
// these lines were the same from 6.9 to 9.9, and one that no longer matches is only a build not counted.

/** A build that ended by itself, well or not. */
export type Build = {
  /** The folder it was started in, with forward slashes. */
  dir: string
  from: number
  to: number
  /** Claude Code ran it. */
  claude: boolean
}

/** A build whose end was not read yet; `skip`: it was cancelled, or is the plugin listing tasks. */
export type OpenBuild = Omit<Build, 'to'> & { skip: boolean }

const LINE =
  /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)\.(\d{3})([+-]\d\d)(\d\d) +\[\w+\] \[org\.gradle\.launcher\.daemon\.server\.[\w.]+\] (?:Received command: Build\{id=[^,]+, currentDir=(.*)\}\.?\r?$|Configuring env variables: \[(.*)\]|(Cancel: daemon is busy)|(The daemon has finished executing the build))/gm

/** Of the variables a build was started with, the log has the names only. */
const hasVariable = (names: string, name: string): boolean => `, ${names},`.includes(`, ${name},`)

/** The builds that end in `text`, whole lines of one log. `open` is the build the text before it left unfinished. */
export const readBuilds = (text: string, open: OpenBuild | null): { builds: Build[]; open: OpenBuild | null } => {
  const builds: Build[] = []
  for (const [, time, ms, hours, minutes, dir, variables, cancelled, finished] of text.matchAll(LINE)) {
    const at = Date.parse(`${time}.${ms}${hours}:${minutes}`)
    // A daemon runs one build at a time: an earlier one without an end is left out.
    if (dir !== undefined) open = { dir: dir.replace(/\\/g, '/').replace(/(.)\/+$/, '$1'), from: at, claude: false, skip: false }
    else if (!open) continue
    // Orca runs plugin workers with ELECTRON_RUN_AS_NODE, which the Gradle they start inherits.
    else if (variables !== undefined) open = { ...open, claude: hasVariable(variables, 'CLAUDECODE'), skip: open.skip || hasVariable(variables, 'ELECTRON_RUN_AS_NODE') }
    else if (cancelled) open = { ...open, skip: true }
    else if (finished) {
      const { skip, ...build } = open
      if (!skip) builds.push({ ...build, to: at })
      open = null
    }
  }
  return { builds, open }
}
