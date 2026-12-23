# JVM Build Runner

An Orca plugin that finds and runs the Gradle tasks and Maven goals of a workspace. The README is the reference:
*How it works* for the behavior, *Development* for what each file does. Read the part you are about to change.

## Commands

No build step and no dependencies: Orca loads the TypeScript files as they are.

```sh
orca plugin types .                        # once per clone: writes .orca/types, which tsc needs
orca plugin test . --json                  # all tests
npx -y -p typescript@7.1.2 tsc --noEmit -p .   # types
orca plugin validate . --json              # manifest
orca plugin logs jvm-builds.runner         # log of the installed plugin
```

All three checks must pass before a change is done. `.github/workflows/check.yml` runs them on Linux and Windows. The
version of TypeScript is there, here, in `release.yml` and in the README: raise it in all of them.

## Words

- **Build**: a Gradle or Maven build, with its **modules**. **Task** also means a Maven phase or goal.
- **Listing**: asking the tool for every task (`gradlew tasks --all`). Before it, tasks come from the build files.
- **Automatic loading**: a listing without a click, of a Gradle build the panel shows open, or that an agent asks for the
  tasks of. It is **due** when the build has no list, or its build files changed.
- **Saved command**: a command line of the person's own. Each side of `&&` is a **step**, a run of the tool of its own.
- **Script**: any command of the person's shell, saved under a name. It belongs to the worktree, not to a build: its tool is
  `shell`.
- **Run**: one task or command started from the panel or by an agent, in its own terminal.
- **Debug tab**: the one of the panel. **Debug view**: a file with its breakpoints, in an editor tab. **Muted**: no breakpoint stops
  anything, whether it is on or off.
- **Connection**: an app that listens for a debugger on this computer, by its port. Several can be connected at once. A **stop** is a thread that a breakpoint or a
  step paused.
- **In debug**: a run started with the bug. The debugger listens on a free port, and each JVM of the run connects to it, as
  an app of its own.
- **Pin**: keeps a task in the Frequent tab. Pins, run counts and saved commands belong to the project, so all its
  worktrees share them.

## Code

- `src/core`, `src/panel/view.ts` and `src/code/view.ts` are pure: no side effects. Those are in `src/services`, called by `src/worker.ts`.
- Panel, Debug view and worker only talk through `src/protocol.ts`.
- Everything put in HTML goes through `esc`.
- Tests sit next to the code (`x.test.ts`) and use `orca/testing`. Worker tests must fake the panel opener, or they open
  the panel in the real Orca.
- Every command must work in POSIX shells and in PowerShell 5, which has no `&&`.
- Gradle and Maven stay equal: when a feature is for one of them only, the README says so.
- Update the README with the behavior, its settings table and its file list included.
- The repo is public: neutral names only (`shop`, `orders`) in code, tests, commits and images.

## Decisions

Ask before changing one of these.

- **Only a Gradle listing runs unasked.** `gradlew` and `mvnw` run the repo's own code. With "Gradle: List tasks
  automatically" on, the default, a build's tasks are listed once the person sees it open, or an agent asks for them
  while "Agents: Let agents run tasks" is on, with no question first. Tasks
  and Maven never start without a click, or an agent's call while "Agents: Let agents run tasks" is on, the
  default: Orca is made for agents, and few people look for a setting. The README says plainly what runs and how to turn
  it off.
- **Agents run tasks, saved commands and scripts, no other shell commands**, and change nothing the person saved.
  Only an exact name starts something. They may restart a run of the person, who is told, but only stop those an agent started.
- After a failed listing, nothing is retried until the person asks or the build files change.
- Build files are not watched: they are compared at each scan.
- A task starts on the first click, and nothing depends on a task's name.
- Ctrl+C and closed terminals are silent: no notification. The commands before and after a task have notifications of
  their own, and so does the after command that follows Ctrl+C.
- A task started in another worktree does not move Orca there.
- **The debugger only reads**, connects and listens only on this computer, and agents have no access to it yet. Agents
  start nothing in debug. Nothing resumes by itself,
  and a stop never moves Orca to another worktree. Disconnecting always lets the app go on.
- **The plugin starts an agent only on a click** (Ask an agent to fix), and asks it to wait for the person's go before it
  changes code.
- **No command comes with a key.** Orca turns off every command of two plugins that have the same one. The person gives them
  keys.
- The Debug view only shows code, and is never the default view of a file. It stays easy to drop, for when Orca lets plugins into
  its own editor.
- A module's Maven phase runs with `-pl … -am`, a goal with `-pl` alone.
- No `package.json` scripts: duknd's Workspace Script Runner has them. The person's own scripts only come from what they typed, never from a file.

## Traps

- **Keep the status bar item in the manifest.** Without one, Orca stops the idle worker, and runs are no longer followed.
- **Orca gives workers few environment variables**: no `JAVA_HOME`, and sometimes a PATH without Java. That is why
  `src/services/tool-env.ts` asks the person's shell. Do not go back to `process.env`.
- **Those variables can hold secrets**: never save or log them. The same goes for a run's output, which is only read to answer an agent,
  and for what the debugger reads.
- Orca gives a custom editor the text of a file, but neither its path nor a line: see `source-id.ts`. It also keeps the view a tab
  has, so opening a file at a line does not leave the Debug view.
- Orca tells plugins neither when a command ends (hence the exit files) nor how to open their own panel (hence
  `orca plugin open`).
- Orca reloads a folder loaded with `plugin dev load` on every save. New capabilities need a new approval.
- **Never move a tag or rewrite a released commit**: Orca refuses the plugin's updates after that.

## Commits and releases

- Conventional Commits, lowercase after the type: `fix: find Java on Windows when listing all tasks`. No version in
  them: a feature or a fix never touches `version`.
- Each change adds its lines to the *Unreleased* section of `CHANGELOG.md`, in the same commit: the behavior, as the person
  sees it. The commit body has the same `- ` bullets.
- Work lands on `main` without a release: Orca installs and updates the plugin from its version tags only, so a push
  to `main` reaches no one.
- A release gathers what is under *Unreleased*, when the person decides. Only the workflow `.github/workflows/release.yml`
  makes one: it runs the checks on Linux, moves *Unreleased* under the version, raises `version`, commits
  `chore(release): X.Y.Z`, tags `vX.Y.Z`, pushes both and creates the GitHub Release page.
- The tag's message is always `JVM Build Runner X.Y.Z: <what changed, in a few words>`, such as
  `JVM Build Runner 0.6.0: commands before and after a task`, never the version alone: the `summary` input gives the words.
- The person starts it. A dry run first, the default, shows the version, the message and the notes, and pushes nothing:

  ```sh
  gh workflow run release.yml -f summary="<what changed>"                    # dry run; -f bump=patch|minor|major to choose
  gh workflow run release.yml -f summary="<what changed>" -f dry_run=false   # the release
  gh run watch
  ```

- Create no tag yourself, and never start the workflow without a dry run the person looked at: a pushed tag never moves.
