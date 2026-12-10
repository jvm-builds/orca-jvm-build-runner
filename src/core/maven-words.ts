// Maven's phases, and how a command says where it runs. Maven runs what it is given in every module:
// - a phase of one module goes with -pl, and with -am, which builds the modules it needs along with it;
// - a goal only works in the modules whose plugin has it: -pl names them, and -am would add others.
import type { MavenBuild, Task } from './build'
import { isTask, joinSteps, stepsOf } from './command-line'

/** The phases of Maven's three lifecycles, in the order they run. */
const CLEAN = ['pre-clean', 'clean', 'post-clean']
const BUILD = [
  'validate', 'initialize', 'generate-sources', 'process-sources', 'generate-resources', 'process-resources', 'compile', 'process-classes',
  'generate-test-sources', 'process-test-sources', 'generate-test-resources', 'process-test-resources', 'test-compile', 'process-test-classes', 'test',
  'prepare-package', 'package', 'pre-integration-test', 'integration-test', 'post-integration-test', 'verify', 'install', 'deploy'
]
const SITE = ['pre-site', 'site', 'post-site', 'site-deploy']

const phase = (name: string, description = ''): Task => ({ name, group: '', description, everywhere: true })

/** The phases people start, which rows show. Each runs those before it. */
export const MAIN_PHASES: readonly Task[] = [
  phase('clean', 'Deletes what earlier builds made.'),
  phase('validate', 'Checks that the project is complete and correct.'),
  phase('compile', 'Compiles the main code.'),
  phase('test', 'Compiles, then runs the unit tests.'),
  phase('package', 'Tests, then makes the jar or war.'),
  phase('verify', 'Packages, then runs the integration tests and checks.'),
  phase('install', 'Verifies, then puts the result in the local repository, for other projects on this machine.'),
  phase('site', 'Generates the documentation site.'),
  phase('deploy', 'Installs, then publishes the result to the remote repository.')
]

const ALL = [...CLEAN, ...BUILD, ...SITE]

/** Every phase. */
export const PHASES: readonly Task[] = ALL.map((name) => MAIN_PHASES.find((one) => one.name === name) ?? phase(name))

export const isPhase = (word: string): boolean => ALL.includes(word)

/** "spring-boot:run": a goal of a plugin. */
const isGoal = (task: string): boolean => task.includes(':')

/** The phases first, in the order of MAIN_PHASES, then the goals by name. */
export const compareTasks = (a: Task, b: Task): number => {
  const [at, bt] = [a, b].map(({ name }) => MAIN_PHASES.findIndex((one) => one.name === name))
  return at >= 0 && bt >= 0 ? at - bt : at >= 0 ? -1 : bt >= 0 ? 1 : a.name.localeCompare(b.name)
}

/** The options that make tasks run in a module and what it groups, or for the whole build ('') in the modules that have them. */
export const placeWords = (build: MavenBuild, module: string, tasks: readonly string[], alsoMake: boolean): string[] => {
  const goals = tasks.filter(isGoal)
  const has = (path: string): boolean => goals.every((goal) => build.goals.get(goal)?.paths.has(path))
  const own = build.modules.find((one) => one.path === module)
  // Gone since the run that is started again. Maven says so; without the option it would take the whole build.
  if (module && !own) return ['-pl', module]
  // Without a phase, the whole build is where the goals are, unless the root project has them: then it is every module.
  const everywhere = goals.length < tasks.length || goals.length === 0 || has('')
  const chosen = own ? build.modules.filter((one) => one === own || (own.below.includes(one.path) && has(one.path))) : everywhere ? [] : build.modules.filter((one) => has(one.path))
  if (chosen.length === 0) return []
  const profiles = [...new Set(chosen.flatMap((one) => one.profile ?? []))]
  const make = alsoMake && goals.length === 0 && tasks.some((task) => BUILD.includes(task))
  return [...(profiles.length > 0 ? [`-P${profiles.join(',')}`] : []), '-pl', chosen.map((one) => one.path).join(','), ...(make ? ['-am'] : [])]
}

/** Options that already say which modules a step is for. */
const SAYS_WHERE = /^(-pl|--projects|-f|--file|-N|--non-recursive|-rf|--resume-from)(=|$)/

/** The line as it is saved and run: each step that does not say where it runs gets the options that do. `module` is the one the editor was opened from. */
export const mavenLine = (build: MavenBuild, line: string, module: string | null, alsoMake: boolean): string =>
  joinSteps(
    stepsOf(line).map((step) => {
      if (step.some((word) => SAYS_WHERE.test(word))) return step
      const where = placeWords(build, module ?? '', step.filter((_, i) => isTask(step, i, 'maven')), alsoMake)
      // The modules built along have no test of that name, which would fail them.
      const lenient = where.includes('-am') && step.some((word) => word.startsWith('-Dtest=')) && !step.some((word) => /failIfNo(Specified)?Tests/.test(word))
      return [...where, ...step, ...(lenient ? ['-Dsurefire.failIfNoSpecifiedTests=false'] : [])]
    })
  )
