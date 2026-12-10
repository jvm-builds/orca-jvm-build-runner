<p align="center">
  <img src="resources/icon.png" alt="" width="112" height="112">
</p>

<h1 align="center">JVM Build Runner</h1>

<p align="center">
  <strong>An <a href="https://github.com/stablyai/orca">Orca</a> plugin for Gradle® and Java projects:<br>find, run and follow every task of your builds from the sidebar.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-f59e0b?style=flat-square" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/Orca-%E2%89%A51.4.291-4ec9b0?style=flat-square" alt="Orca 1.4.291 or newer">
</p>

![The All, Frequent and Running tabs side by side](resources/screenshot.png)

## ✨ Features

- 🌳 **Every build of the workspace**: modules from `include` and `includeFlat`, and, once you ask, **all** their tasks from `gradlew tasks --all`, as a build → module → task tree
- ⚡ **One-click run**: click a task to run it in a new Orca terminal; click it again to jump to that terminal
- 🔗 **Your own commands**: chain tasks with `&&`, with completion over every task of the build, and keep them under a name
- ✅ **Every run followed to its end**: ✓, ✗ with the exit code, or stopped, with how long it took
- 🔔 **Notifications** when a run ends (always, only failures, or never)
- 📊 **Status bar**: what runs and at which step, and one click to the Frequent tab
- 🕘 **Frequent tab**: your most-run tasks, and those you pinned ⭐
- 🌿 **By worktree**: pins, counts and commands are shared by all worktrees of a project, and you can run or stop a task in another one without leaving yours
- ⏱️ **Build times** (experiment, off by default): how long you waited for this project's builds
- 🐘 **Your Gradle**: the build's wrapper (`gradlew`) or a local installation, with your extra arguments; bash, zsh or PowerShell
- 🛡️ **Nothing runs unasked**: the plugin never starts a repository's Gradle without a click

## 🚀 Install

In Orca, **Settings → Plugins → Add plugin → From a Git URL…**, with `https://github.com/ojacquemart/orca-jvm-build-runner`.

Or on the command line:

```sh
orca plugin install ojacquemart/orca-jvm-build-runner
```

The plugin runs code (a small Node worker), so Orca asks for approval first: the command exits with
`approval_required` and prints the access it asks for (see [Permissions](#-permissions)) plus a
fingerprint. Run it again with that fingerprint to approve:

```sh
orca plugin install ojacquemart/orca-jvm-build-runner --approve <fingerprint>
```

> Plugins must be turned on in **Settings → Plugins**.

## 🧭 Usage

1. Open a workspace (a Git worktree or folder) that contains a Gradle build.
2. Click the **JVM Builds** icon in Orca's right sidebar.
3. In the All tab, click a task (or press <kbd>Enter</kbd> on it) to run it.
4. Click **List all tasks** on a build to see more than the basic tasks. That runs the build's own code: only do it for
   builds you trust.

Hover a row for its actions:

| Icon | Action |
| --- | --- |
| ▶ | Run the task in a new terminal |
| `>_` | Go to the terminal of a running task |
| ⟳ | Restart: close the terminal and run the task again |
| ■ | Stop a running task: close its terminal |
| ☆ / ★ | Pin to / unpin from the Frequent tab |
| ✎ / 🗑 | Change or delete a command of your own (deleting takes a second click) |

<kbd>Esc</kbd> clears the search box. The panel refreshes when you switch workspace or branch, and when you open or close terminals.

### The tree

Each build lists first every task name of the build, with its group and how many modules have it. These run without a
module prefix (`gradlew build`), so Gradle runs them in every module that has the task. The modules follow, closed; their
tasks run as `gradlew :module:task`. Searching opens everything that matches. Builds with more than 10 modules start closed.

### Your own commands

**+ New command** on a build opens an editor for a command line and its name:

```text
Name     Reset DB and run
Command  :app:flywayClean :app:flywayMigrate && :app:bootRun
```

- **Completion.** Part of a name is enough: `app mig` finds `:app:flywayMigrate`. <kbd>Tab</kbd> or <kbd>Enter</kbd> puts
  the suggestion in with its full path, <kbd>↑</kbd> <kbd>↓</kbd> choose another, <kbd>Esc</kbd> hides them. The tasks are
  those Gradle listed for this build, else for the same build in another worktree, else the basic ones from the build files.
- **`>_` on a module** opens the same editor with that module's tasks first: there, `clean` means `:app:clean`.
- **Steps.** Each side of `&&` is a Gradle run of its own, started only once the one before succeeded. Tasks of a single
  run have no certain order: with `org.gradle.parallel`, Gradle may start one before another that it should wait for.
  Options such as `-x test` belong to their step.
- **Save** lists the command under *My commands* on top of its build and pins it, so it shows in the Frequent tab of every
  worktree of the project. Unpinning only takes it out of that tab. ✎ changes it, from either tab.
- **Run once** runs the line without keeping or counting it.

A command runs in one terminal. Its row and the status bar say which step is on (`2/2 bootRun`), and one notification
follows at the end, which names the step that failed. ⟳ starts again from the first step, with the command as it is now.

### Frequent and Running: one section per worktree

The worktree you are in comes first, then the others of the same project. Worktrees of other projects show only
while one of their tasks runs, or has ended and still has its terminal. Each section lists what runs, then the
pinned tasks, then the most used ones.

- Pins and run counts belong to the project: pin a task once and it shows in all its worktrees, new ones included.
- Rows only act through their buttons, as the same task is listed several times. The buttons name the worktree.
- A task started in another worktree runs there without taking you to it; `>_` does.
- A task shows wherever its module exists, even before you asked that worktree's Gradle for its tasks.

### Status bar

The ▶ in Orca's status bar opens the panel on the Frequent tab (in about a second: Orca has no plugin call for it,
so the plugin runs `orca plugin open`). While tasks run, it shows which. It turns red when a task failed, until
you click it. **General: Show in status bar** hides it, always or while nothing runs.

The same action is in Orca's command palette as **Show frequent tasks**.

### Build times (experiment)

With **Gradle: Track build times** on, the Frequent tab ends with a line such as `Builds: you 18m today · 42m in 7 days`.
Click it for the times by worktree. **Gradle: Days of build times** sets how far back it goes: 2 to 14 days, as Gradle
deletes its logs after 14.

- It counts the builds of the project you are in, wherever they were started: panel, terminal or IDE. Builds that
  Claude Code ran are shown apart.
- A build counts when it ended by itself, well or not; a cancelled one, such as a server you stopped, does not.
  Builds that ran side by side count once.
- The times come from the logs Gradle keeps in `~/.gradle/daemon`. They are a few seconds shorter than those of the
  panel, as they leave out Gradle's own start. Those logs do not name the tasks, so there are no times by task.
- Nothing is saved. Gradle's logs are not a documented format: if a version changes them, its builds are not counted.
- A deleted worktree still counts when its build was in a subfolder, such as `backend`, that the project still has.

## ⚙️ Settings

**Settings → Plugins → JVM Build Runner**

| Setting | Description | Default |
| --- | --- | --- |
| Gradle: Distribution | `Wrapper (gradlew)` or `Local installation` | `Wrapper` |
| Gradle: Local installation | Gradle home folder or `gradle` executable; empty = `gradle` from the PATH | empty |
| Gradle: Extra arguments | Added to every run and task listing, e.g. `--offline` | empty |
| Gradle: Track build times | Show how long this project's builds took, at the end of the Frequent tab | off |
| Gradle: Days of build times | How many days they go back, today included (2 to 14) | 7 |
| Terminal: Shell syntax | `POSIX` (bash, zsh, Git Bash) or `PowerShell`, for the command typed into the terminal | `POSIX` |
| General: Notify when a task finishes | `Always`, `Only failures` or `Never` | `Always` |
| General: Show in status bar | `Always`, `Only while a task runs` or `Never` | `Always` |
| General: Folder scan depth | Folder levels below the workspace root searched for builds (0 = root only, max 4) | `2` |
| General: Frequently run count | Most used tasks in each section of the Frequent tab, pinned ones excluded (max 20) | `5` |

## 🔬 How it works

**Finding builds.** A folder with `settings.gradle(.kts)` is a build. Its modules come from `include`
(folders below it: `a:b` is `a/b`) and `includeFlat` (folders next to it), and those folders are never
listed again as builds of their own. When the settings compute their includes in code, sub-folders (two
levels) with a build file are listed instead. A lone `build.gradle(.kts)` that no build includes is a
build without modules. Folders such as `build`, `out`, `target`, `node_modules` and hidden ones are never searched.

**Finding tasks.** A new build first shows basic tasks, read from its build files: `assemble`, `build`, `check`,
`clean`, `test`, `bootRun` / `run` when the Spring Boot / `application` plugin is applied, and tasks declared
with `tasks.register(...)` / `task x` in the build file, `gradle/*.gradle` and `buildSrc`. **List all tasks** runs
`gradlew tasks --all --console=plain -q` in the background (in the build folder, stopped after 5 minutes); the result
is kept. When the build files change, the build says the tasks may be out of date; click ↻ on it to ask Gradle again.
If Gradle fails, its error shows on the build.

**Which Gradle.** By default the build's wrapper: the `gradlew` next to the settings file, else the nearest
one in a parent folder up to the workspace root. Commands run from the build folder:
`cd <build> && ./gradlew :module:task` (PowerShell: `Set-Location -LiteralPath '<build>'; .\gradlew.bat :module:task`).
With **Gradle: Distribution** set to *Local installation*, or for a build without a wrapper, the plugin uses
**Gradle: Local installation** or `gradle` from the PATH.

**Knowing when a run ends.** Orca does not tell plugins when a terminal's command ends, so the line typed into the
terminal saves the command's exit code to a small file when it ends, however it ends:

```sh
( trap 'echo $? >| <cache>/runs/<id>' EXIT; trap 'exit 130' INT TERM HUP; cd <build> && ./gradlew build )
```

PowerShell does the same with `try { … } finally { … }`. While tasks run, the worker looks for their files
once a second; nothing is read from your terminals. Between the steps of a command, the line also writes how many
are done to `<id>.step`.

- Ctrl+C marks the run as stopped, and closing its terminal removes it: neither is notified.
- Runs go on being followed when Orca restarts. Those that ended meanwhile are marked without a notification.
- A finished run stays listed until you close its terminal; ⟳ runs it again.

**Files it keeps.** In your user cache folder (`%LOCALAPPDATA%`, `~/Library/Caches` or `~/.cache`), under
`orca-jvm-build-runner`: `runs/` holds the exit codes and steps, deleted once the run ended, and `gradle/` one task list
per build, deleted after 90 days. You can delete the folder at any time: builds then ask for **List all tasks** again.

## 🔐 Permissions

| Capability | Why the plugin needs it |
| --- | --- |
| `workspace:read` | Find the worktrees and their folders; list terminals to know which runs are still alive |
| `workspace:write` | Go to a task's terminal |
| `terminal:send` | Open a terminal that runs the task, and close it on stop or restart |
| `notifications:show` | Tell you when a task finished |
| `storage:own` | Keep runs, run counts, pins and your commands |
| `settings:own` | Read the settings above |

The worker reads Gradle build files with Node on your machine, runs `gradlew tasks --all` itself when you click
**List all tasks**, and Orca's own command line when you click its status bar item. With **Gradle: Track build times**
on, it also reads Gradle's logs, and keeps only the time, the folder and who started a build, in memory. The plugin sends
nothing over the network; Gradle may download what your build needs, as it does on the command line.

## 🗺️ Limitations

- **Gradle only**, for now.
- **Remote (SSH) workspaces** are not supported yet: the worker can only read files on the machine running Orca.
- Only tasks started from the panel appear in the Running tab.

## 🛠️ Development

No build step: Orca loads the TypeScript files as they are.

```sh
git clone https://github.com/ojacquemart/orca-jvm-build-runner.git && cd orca-jvm-build-runner
orca plugin dev load .       # prints a fingerprint: run it again with --approve <fingerprint>
orca plugin types .          # typings, then: npx -p typescript tsc -p .
orca plugin test . --json    # unit tests: core logic, worker, panel store and view
orca plugin validate . --json
```

Orca reloads the plugin on every save; code edits do not need a new approval.

```text
orca-plugin.json          manifest: panel, status bar item, settings, capabilities
src/
  worker.ts               Node worker: answers the panel, starts tasks, notifies
  protocol.ts             typed requests and events between panel and worker
  services/               the worker's side effects
    scan.ts               the Gradle builds of the workspace
    gradle-tasks.ts       Gradle's task lists: asked for on click, one file per build
    runs.ts               follows runs until they end or their terminal is closed
    exit-files.ts         the files exit codes are saved to
    favorites.ts          pins and run counts, kept once per project
    commands.ts           the saved commands, kept once per project
    command-help.ts       what the command editor knows of a build's tasks
    build-logs.ts         reads the logs of Gradle's daemons
    workspace.ts          the worktrees, the focused one, their terminals
    orca-cli.ts           opens the plugin's panel
    cell.ts               one stored value, held in memory and saved in order
    cache-dir.ts, settings.ts
  core/                   logic shared by worker and panel
    gradle.ts             finds builds, modules and tasks
    gradle-command.ts     command lines and quoting
    command-line.ts       reads a typed command: steps, tasks, options
    complete.ts           completion and notes for the command editor
    build-log.ts          finds builds in Gradle's logs
    build-times.ts        how long they took, by day and worktree
    run-status.ts         saving the exit code, how a run ended, notification text
    status-item.ts        what the status bar shows
    sections.ts           the Frequent and Running tabs: a section per worktree
    worktrees.ts          keys shared by the worktrees of a project
    runner-state.ts       run counts and pins
    filter.ts             search, and what one answer to the panel carries
    gradle-runner.ts, node-fs.ts, types.ts
  panel/
    index.html, panel.css markup and styles (Orca theme variables)
    view.ts               state → HTML (pure, escaped): the tabs and the All tab
    sections-view.ts      the Frequent and Running tabs
    times-view.ts         the line with the build times
    store.ts              panel state and actions (no DOM)
    editor.ts             the command editor's state and actions (no DOM)
    editor-box.ts         draws the command editor and reads its keys
    main.ts               wires the store, DOM events and Orca events
    html.ts, icons.ts
  fixtures/               sample builds used by the tests
```

## 🙏 Where it comes from

JVM Build Runner started from [**Workspace Script Runner**](https://github.com/duknd/orca-workspace-script-runner) by
[duknd](https://github.com/duknd), whose commits open this repository's history. The panel, its look and the way it runs
things in terminals are theirs. Their plugin runs `package.json` scripts; the two work side by side.

## 📄 License

[MIT](LICENSE) © duknd (Nguyễn Đăng Đức) and Olivier Jacquemart

Gradle is a registered trademark of Gradle, Inc.; Java is a registered trademark of Oracle and/or its affiliates.
This plugin is an independent project, neither made nor endorsed by them.
