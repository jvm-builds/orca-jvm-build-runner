<p align="center">
  <img src="resources/icon.png" alt="Workspace Script Runner" width="112" height="112">
</p>

<h1 align="center">Workspace Script Runner for Orca</h1>

<p align="center">
  <strong>Find and run every <code>package.json</code> script of your Orca workspace from the sidebar. 🚀</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/duknd/orca-workspace-script-runner?style=flat-square" alt="License"></a>
  <img src="https://img.shields.io/badge/Orca-%E2%89%A51.4.291-4ec9b0?style=flat-square" alt="Orca >= 1.4.291">
  <img src="https://img.shields.io/badge/package%20managers-npm%20%7C%20pnpm%20%7C%20yarn%20%7C%20bun-f9ad00?style=flat-square" alt="npm, pnpm, yarn, bun">
</p>

<p align="center">
  The <a href="https://github.com/stablyai/orca">Orca</a> port of the
  <a href="https://github.com/duknd/workspace-script-runner">Workspace Script Runner</a> VS Code extension.
</p>

---

## 📸 Screenshot

![Workspace Script Runner: All, Frequent and Running tabs](resources/screenshot.png)

## ✨ Features

- 📦 **Monorepo aware**: lists the workspace root and every sub-folder with a `package.json` (depth configurable)
- 🐘 **Gradle builds**: every build of the workspace (`settings.gradle(.kts)`, or a lone `build.gradle`), its modules from `include` and `includeFlat`, and, once you ask, **all** their tasks from `gradlew tasks --all`, as a build → module → task tree; run through the wrapper (`gradlew`) or a local Gradle
- 🔗 **Your own Gradle commands**: chain tasks with `&&`, with completion over every task of the build, and keep them under a name
- 🛟 **Second click**: tasks that must not start by accident, such as one that wipes a database, ask first
- 🔍 **Package manager detection**: npm, pnpm, yarn, bun, from the `packageManager` field or the nearest lock file
- ⚡ **One-click run**: click a script in the All tab to run it in a new Orca terminal; click it again to jump to that terminal
- 🌿 **By worktree**: the Frequent and Running tabs have a section per worktree of the project, so you can run or stop a script in another one without leaving yours
- 🔎 **Search**: filter by script name, command or project as you type
- 📋 **Running tab**: every script started from the panel, with focus, restart and stop; finished runs show ✓, ✗ with their exit code, or stopped, and their duration
- 🔔 **Notifications**: a desktop notification when a script or Gradle task ends (always, only failures, or never)
- 📊 **Status bar**: which scripts run, and one click to the Frequent tab
- 🕘 **Frequent tab**: your most-run scripts, with run counts you can reset
- ⭐ **Pin**: keep favourite scripts at the top of the Frequent tab, in every worktree of the project
- ⏱️ **Build times** (experiment, off by default): how long you waited for this project's Gradle builds
- 🎨 **Theme aware**: follows Orca's light and dark themes; icons match the VS Code extension
- 💾 **Remembers**: runs, counts and pins survive Orca restarts; the panel keeps its state while hidden

## 🚀 Install

```sh
orca plugin install duknd/orca-workspace-script-runner
```

The plugin runs code (a small Node worker), so Orca asks for approval first: the command exits with
`approval_required` and prints the access it asks for (see [Permissions](#-permissions)) plus a
fingerprint. Re-run it with that fingerprint to approve:

```sh
orca plugin install duknd/orca-workspace-script-runner --approve <fingerprint>
```

> Plugins must be turned on in **Settings → Plugins**.

<details>
<summary>Install from a local clone (development)</summary>

```sh
git clone https://github.com/duknd/orca-workspace-script-runner.git
orca plugin dev load ./orca-workspace-script-runner                         # prints the fingerprint
orca plugin dev load ./orca-workspace-script-runner --approve <fingerprint>
```

Orca reloads the plugin on every save; code edits do not need a new approval.
</details>

## 🧭 Usage

1. Open a workspace (a Git worktree or folder) that contains a `package.json`.
2. Click the **Workspace Scripts** icon in Orca's right sidebar.
3. Projects appear as collapsible groups with their package manager and path.
4. In the All tab, click a script (or press <kbd>Enter</kbd> on it) to run it. Hover a row for its actions:

| Icon | Action |
| --- | --- |
| ▶ | Run the script in a new terminal named `<script> · <project>` |
| `>_` | Focus the terminal of a running script |
| ⟳ | Restart: close the terminal and run the script again |
| ■ | Stop a running script: close its terminal |
| ☆ / ★ | Pin to / unpin from the Frequent tab |
| ✎ / 🗑 | Change or delete a Gradle command of your own (deleting takes a second click) |

<kbd>Esc</kbd> clears the search box. The panel refreshes when you switch workspace or branch, and when you open or close terminals.

### Frequent and Running: one section per worktree

The worktree you are in comes first, then the others of the same project. Worktrees of other projects show only
while one of their scripts runs, or has ended and still has its terminal. Each section lists what runs, then the
pinned scripts, then the most used ones.

- Pins and run counts belong to the project: pin a script once and it shows in all its worktrees, new ones included.
- Rows only act through their buttons, as the same script is listed several times. The buttons name the worktree.
- A script started in another worktree runs there without taking you to it; `>_` does.
- A Gradle task shows wherever its module exists, even before you asked that worktree's Gradle for its tasks.

### Build times (experiment)

With **Gradle: Track build times** on, the Frequent tab ends with a line such as `Builds: you 18m today · 42m in 7 days`.
Click it for the times by worktree. **Gradle: Days of build times** sets how far back it goes: 2 to 14 days, as Gradle
deletes its logs after 14.

- It counts the Gradle builds of the project you are in, wherever they were started: panel, terminal or IDE. Builds that
  Claude Code ran are shown apart. npm scripts are not counted.
- A build counts when it ended by itself, well or not; a cancelled one, such as a server you stopped, does not.
  Builds that ran side by side count once.
- The times come from the logs Gradle keeps in `~/.gradle/daemon`. They are a few seconds shorter than those of the
  panel, as they leave out Gradle's own start. Those logs do not name the tasks, so there are no times by task.
- Nothing is saved. Gradle's logs are not a documented format: if a version changes them, its builds are not counted.
- A deleted worktree still counts when its build was in a subfolder, such as `ShopServer`, that the project still has.

### Status bar

The ▶ in Orca's status bar opens the panel on the Frequent tab (in about a second: Orca has no plugin call for it,
so the plugin runs `orca plugin open`). While scripts run, it shows which. It turns red when a script failed, until
you click it. **General: Show in status bar** hides it, always or while nothing runs.

The same action is in Orca's command palette as **Show frequent scripts**.

### Gradle commands of your own

**+ New command** on a Gradle build opens an editor for a command line and its name:

```text
Name     Reset DB and deploy
Command  :orders:seedDB && :orders:deployToStaging
```

- **Completion.** Part of a name is enough: `ord seed` finds `:orders:seedDB`. <kbd>Tab</kbd> or <kbd>Enter</kbd> puts
  the suggestion in with its full path, <kbd>↑</kbd> <kbd>↓</kbd> choose another, <kbd>Esc</kbd> hides them. The tasks are
  those Gradle listed for this build, else for the same build in another worktree, else the basic ones from the build files.
- **`>_` on a module** opens the same editor with that module's tasks first: there, `clean` means `:app:clean`.
- **Steps.** Each side of `&&` is a Gradle run of its own, started only once the one before succeeded. Tasks of a single
  run have no certain order: with `org.gradle.parallel`, Gradle may deploy before it starts to reset the database.
  Options such as `-x test` belong to their step.
- **Save** lists the command under *My commands* on top of its build and pins it, so it shows in the Frequent tab of every
  worktree of the project. Unpinning only takes it out of that tab. ✎ changes it, from either tab.
- **Run once** runs the line without keeping or counting it.

A command runs in one terminal. Its row and the status bar say which step is on (`1/2 seedDB`), and one notification
follows at the end, which names the step that failed. ⟳ starts again from the first step, with the command as it is now.

**Ask before running.** The tasks and scripts of this setting only start on a second click, on *Run?*, alone or
inside a command. It holds `seedDB*` at first, as such tasks often wipe a database. `*` stands for any text, and a path
such as `:prod:deploy` names one task only.

## ⚙️ Settings

**Settings → Plugins → Workspace Script Runner**

| Setting | Description | Default |
| --- | --- | --- |
| JS: Default package manager | Runs `package.json` scripts when neither a `packageManager` field nor a lock file is found (`auto` = npm) | `auto` |
| Gradle: List builds | List Gradle builds, their modules and tasks | on |
| Gradle: Distribution | `Wrapper (gradlew)` or `Local installation` | `Wrapper` |
| Gradle: Local installation | Gradle home folder or `gradle` executable; empty = `gradle` from the PATH | empty |
| Gradle: Extra arguments | Added to every Gradle run and task listing, e.g. `--offline` | empty |
| Gradle: Track build times | Show how long this project's Gradle builds took, at the end of the Frequent tab | off |
| Gradle: Days of build times | How many days they go back, today included (2 to 14) | 7 |
| Terminal: Shell syntax | `POSIX` (bash, zsh, Git Bash) or `PowerShell`, for the command typed into the terminal | `POSIX` |
| General: Notify when a script finishes | `Always`, `Only failures` or `Never` | `Always` |
| General: Ask before running | Tasks and scripts that need a second click, separated by commas; empty = never ask | `seedDB*` |
| General: Show in status bar | `Always`, `Only while a script runs` or `Never` | `Always` |
| General: Folder scan depth | Folder levels below the workspace root searched for `package.json` and Gradle builds (0 = root only, max 4) | `2` |
| General: Frequently run count | Most used scripts in each section of the Frequent tab, pinned ones excluded (max 20) | `5` |

Folders `node_modules`, `dist`, `build`, `out`, `coverage`, `vendor`, `tmp`, `target` and hidden folders are never scanned.

### How the package manager is picked

1. The project's own `packageManager` field, e.g. `"pnpm@9.1.0"`.
2. The nearest lock file, walking up from the project folder to the workspace root:
   `pnpm-lock.yaml` → pnpm, `yarn.lock` → yarn, `bun.lock` / `bun.lockb` → bun, `package-lock.json` → npm.
   A package inside a pnpm monorepo therefore runs with pnpm even without its own lock file.
3. The **Default package manager** setting.

Scripts run as `cd <project> && <pm> run <script>` (`yarn <script>` for yarn).

### Gradle

**Finding builds.** A folder with `settings.gradle(.kts)` is a build. Its modules come from `include`
(folders below it: `a:b` is `a/b`) and `includeFlat` (folders next to it), and those folders are never
listed again as builds of their own. When the settings compute their includes in code, sub-folders (two
levels) with a build file are listed instead. A lone `build.gradle(.kts)` that no build includes is a
build without modules. Builds are searched as deep as **Folder scan depth**.

**Finding tasks.** A new build first shows basic tasks, read from its build files: `assemble`, `build`, `check`,
`clean`, `test`, `bootRun` / `run` when the Spring Boot / `application` plugin is applied, and tasks declared
with `tasks.register(...)` / `task x` in the build file, `gradle/*.gradle` and `buildSrc`. Click **List all
tasks** to run `gradlew tasks --all --console=plain -q` in the background (in the build folder, stopped after
5 minutes); the result is kept. That runs the build's own code, so the plugin never does it without a click:
only ask for builds you trust. When the build files change, the build says the tasks may be out of date; click
↻ on the build to ask Gradle again. If Gradle fails, its error shows on the build.

**The tree.** Each build lists first every task name of the build, with its group and how many modules have
it: these run without a module prefix (`gradlew deployToStaging`), so Gradle runs them in every
module that has the task. Modules follow, collapsed; their tasks run as `gradlew :module:task`. Searching
opens everything that matches. Builds with more than 10 modules start collapsed.

**Your own commands.** See [below](#gradle-commands-of-your-own).

**Which Gradle.** By default the build's wrapper: the `gradlew` next to the settings file, else the nearest
one in a parent folder up to the workspace root. Commands run from the build folder:
`cd <build> && ./gradlew :module:task` (PowerShell: `Set-Location -LiteralPath '<build>'; .\gradlew.bat :module:task`).
With **Gradle: Distribution** set to *Local installation*, or for a build without a wrapper, the plugin uses
**Gradle: Local installation** (a Gradle home or executable) or `gradle` from the PATH.
**Gradle: Extra arguments** are added to every run and to the task listing.

### Knowing when a run ends

Orca does not tell plugins when a terminal's command ends, so the line typed into the terminal saves the
command's exit code to a small file when it ends, however it ends:

```sh
( trap 'echo $? >| <cache>/runs/<id>' EXIT; trap 'exit 130' INT TERM HUP; cd <project> && npm run build )
```

PowerShell does the same with `try { … } finally { … }`. While scripts run, the worker looks for their files
once a second; nothing is read from your terminals. Between the steps of a Gradle command, the line also writes how many
are done to `<id>.step`. The run then turns ✓ or ✗ with its exit code and duration,
and a notification follows.

- Ctrl+C marks the run as stopped, and closing its terminal removes it: neither is notified.
- Runs go on being followed when Orca restarts. Those that ended meanwhile are marked without a notification.
- A finished run stays listed until you close its terminal; ⟳ runs it again.

### Files it keeps

In your user cache folder (`%LOCALAPPDATA%`, `~/Library/Caches` or `~/.cache`), under `orca-script-runner`:
`runs/` holds the exit codes and steps, deleted once the run ended, and `gradle/` one task list per build, deleted after 90 days.
You can delete the folder at any time: Gradle builds then ask for **List all tasks** again.

## 🔐 Permissions

| Capability | Why the plugin needs it |
| --- | --- |
| `workspace:read` | Find the worktrees and their folders; list terminals to know which runs are still alive |
| `workspace:write` | Focus a script's terminal |
| `terminal:send` | Open a terminal that runs the script, and close it on stop or restart |
| `notifications:show` | Tell you when a script finished |
| `storage:own` | Keep runs, run counts, pins and your Gradle commands |
| `settings:own` | Read the settings above |

The worker reads `package.json` and Gradle build files with Node on your machine, runs `gradlew tasks --all`
itself when you click **List all tasks**, and Orca's own command line when you click its status bar item. With
**Gradle: Track build times** on, it also reads Gradle's logs, and keeps only the time, the folder and who started a build, in memory. The plugin sends nothing over the network; Gradle may
download what your build needs, as it does on the command line.

## 🆚 Compared with the VS Code extension

| VS Code extension | This plugin |
| --- | --- |
| All Scripts / Frequently Run / Running Scripts views | All / Frequent / Running tabs |
| Root + 1 folder level | Root + up to 4 levels (`Folder scan depth`) |
| Lock file in the project folder | `packageManager` field, then lock files up to the workspace root |
| Run, stop, restart, focus terminal, pin, reset counts | ✅ Same |
| Debug Script | ❌ Orca has no debugger API |
| Copy Command | ❌ Not yet (the command is shown in the row and its tooltip) |
| Per-project package manager override | ❌ Not yet (use the `packageManager` field) |
| Multi-root workspaces | All tab: the focused Orca workspace. Frequent and Running: every worktree of the project |

## 🗺️ Limitations

- **Remote (SSH) workspaces** are not supported yet: the worker can only read files on the machine running Orca.
- Only scripts started from the panel appear in the Running tab.

## 🛠️ Development

No build step: Orca loads the TypeScript files as they are.

```sh
npx -p typescript tsc -p .   # type-check (typings come from `orca plugin types .`)
orca plugin test . --json    # unit tests: core logic, worker, panel store and view
orca plugin validate . --json
orca plugin dev watch . --check --shot .orca/shots   # load into Orca, stream logs, screenshot on save
```

```text
orca-plugin.json          manifest: panel, status bar item, settings, capabilities
src/
  worker.ts               Node worker: answers the panel, starts scripts, notifies
  protocol.ts             typed requests and events between panel and worker
  services/               the worker's side effects
    runs.ts               follows runs until they end or their terminal is closed
    exit-files.ts         the files exit codes are saved to
    scan.ts               package.json projects and Gradle builds of the workspace
    gradle-tasks.ts       Gradle's task lists: asked for on click, one file per build
    favorites.ts          pins and run counts, kept once per project
    commands.ts           the saved Gradle commands, kept once per project
    command-help.ts       what the command editor knows of a build's tasks
    build-logs.ts         reads the logs of Gradle's daemons
    workspace.ts          the worktrees, the focused one, their terminals
    orca-cli.ts           opens the plugin's panel
    cell.ts               one stored value, held in memory and saved in order
    cache-dir.ts, settings.ts
  core/                   logic shared by worker and panel
    scanner.ts            finds package.json projects
    gradle.ts             finds Gradle builds, modules and tasks
    package-manager.ts    detection, command lines and quoting
    command-line.ts       reads a typed Gradle command: steps, tasks, options
    complete.ts           completion and notes for the command editor
    ask.ts                which tasks take a second click
    build-log.ts          finds builds in Gradle's logs
    build-times.ts        how long they took, by day and worktree
    run-status.ts         saving the exit code, how a run ended, notification text
    status-item.ts        what the status bar shows
    sections.ts           the Frequent and Running tabs: a section per worktree
    worktrees.ts          script keys shared by the worktrees of a project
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
    icons.ts              SVG icons shared with the VS Code extension
  fixtures/               sample workspaces used by the worker tests
```

## 📄 License

[MIT](LICENSE) © [**duknd**](https://github.com/duknd)