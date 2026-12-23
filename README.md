<p align="center">
  <img src="resources/icon.png" alt="" width="112" height="112">
</p>

<h1 align="center">JVM Build Runner</h1>

<p align="center">
  <strong>An <a href="https://github.com/stablyai/orca">Orca</a> plugin for Gradle®, Apache Maven™ and Java projects:<br>find, run and follow every task of your builds, from the sidebar or from an agent's chat,<br>and debug the app they start.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-f59e0b?style=flat-square" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/Orca-%E2%89%A51.4.291-4ec9b0?style=flat-square" alt="Orca 1.4.291 or newer">
</p>

![The All, Frequent and Running tabs side by side](resources/screenshot.png)

With **General: Palette** set to `IDEA`:

![The same tabs with the palette IDEA](resources/screenshot-idea.png)

## ✨ Features

- 🌳 **Every build of the workspace**, Gradle and Maven alike, as a build → module → task tree, with Gradle's tasks in
  their groups, as IntelliJ shows them
- 🤖 **Agent mode**: ask an agent in Orca to "run the orders tests" or "stop the server, then deploy orders". It
  runs your tasks, commands and scripts, and you follow them in the panel. Nothing to set up: see [Agent mode](#agent-mode)
- ⚡ **Or in one click**: click a task to run it in a new Orca terminal; click it again to jump to that terminal
- 🔗 **Your own commands**: chain tasks with `&&`, with completion over everything the build can run, and keep them under a name
- 📜 **Your own scripts**, next to the builds: give any command a name, such as one that starts or stops a local server
- 🪝 **Run options**, as IntelliJ's run configurations have them: environment variables, Spring profiles, JVM options and
  program arguments for the app a task starts, and a command of yours before it (`docker compose up -d db`) and after it
  (`docker compose down`), on success or every time
- 🐞 **Debugger**: start a task in debug in one click, or connect to a running Java app, stop it at a line and look at its
  variables, without leaving Orca: see [Debugging](#debugging)
- ✅ **Every run followed to its end**: its name green while it runs and once it passed, red once it failed, with ✓, ✗ and
  the exit code, or stopped, how long it took, and how many tests passed and failed: `✓ 214 ✗ 2`
- 🔔 **Notifications** when a run ends, and for each command before and after it (always, only failures, or never)
- 📊 **Status bar**: what runs and at which step, and one click to the Frequent tab
- 🕘 **Frequent tab**: your most-run tasks, and those you pinned ⭐
- 🌿 **By worktree**: pins, counts, commands and scripts are shared by all worktrees of a project, and you can run or stop a task in another one without leaving yours
- ⏱️ **Build times** (experiment, Gradle only, off by default): how long you waited for this project's builds
- 🧰 **Your Gradle, your Maven**: the build's wrapper (`gradlew`, `mvnw`) or a local installation, with your extra arguments; bash, zsh or PowerShell
- 📋 **Every Gradle task, by itself**: a build's tasks load when you open it and again when its build files changed. This
  runs the build's own code without a click: [read this](#loading-gradles-tasks) before you open a repository you do not trust

## 🚀 Install

In Orca, **Settings → Plugins → Add plugin → From a Git URL…**, with `https://github.com/jvm-builds/orca-jvm-build-runner`.

Or on the command line:

```sh
orca plugin install jvm-builds/orca-jvm-build-runner
```

The plugin runs code (a small Node worker), so Orca asks for approval first: the command exits with
`approval_required` and prints the access it asks for (see [Permissions](#-permissions)) plus a
fingerprint. Run it again with that fingerprint to approve:

```sh
orca plugin install jvm-builds/orca-jvm-build-runner --approve <fingerprint>
```

> Plugins must be turned on in **Settings → Plugins**.

## 🧭 Usage

1. Open a workspace (a Git worktree or folder) that contains a Gradle or Maven build.
2. Click the **JVM Build Runner** icon in Orca's right sidebar.
3. In the All tab, click a task (or press <kbd>Enter</kbd> on it) to run it.
4. Gradle builds load all their tasks while you look at them: see [Loading Gradle's tasks](#loading-gradles-tasks). Maven
   builds offer **List all goals** when some of their plugins were never downloaded. Both run the build's own code: only
   do it for builds you trust.
5. Or ask an agent: "run the tests of orders". See [Agent mode](#agent-mode).

On this page, a *task* is also a phase or a goal of Maven.

The panel looks like the Gradle and Maven tool windows of IntelliJ IDEA, in Orca's theme colours, light or dark, or in
colours near IntelliJ's with **General: Palette** set to `IDEA`. A task
shows a gear, a command or script of your own `>_`, and Gradle's task groups a folder. Once a task runs, its name turns
green, and its icon shows how it goes: ❚❚ while it runs (a spinner in Frequent and Running), then ✓ and green when it
passed, ✗ and red when it failed, or ■ when it was stopped. It stays so until you close its terminal, also when Orca
restarts.

Hover a row for its actions:

| Icon | Action |
| --- | --- |
| ▶ | Run the task in a new terminal |
| 🐞 | Run it in debug: the debugger connects to every JVM it starts (see [Start a task in debug](#start-a-task-in-debug)) |
| `>_` | Go to the terminal of a running task |
| ⟳ | Restart: close the terminal and run the task again |
| ■ | Stop a running task: close its terminal |
| ☆ / ★ | Pin to / unpin from the Frequent tab. On a line typed to run once, yours or an agent's, ☆ saves it as a command named after the line, pinned |
| ✎ / 🗑 | Change or delete a command or script of your own (deleting takes a second click) |
| ─●─ | Run options: commands before or after the task, and the options of its app (see [Run options](#run-options)) |

<kbd>Esc</kbd> clears the search box. The panel refreshes when you switch workspace or branch, and when you open or close terminals.

### The tree

[My scripts](#your-own-scripts) come first, then the builds. Each build lists first every task name of the build, with
which modules have it. In a build with modules, those tasks sit in a **Tasks** node, open, as IntelliJ shows them; the
modules follow, closed. My commands stay above. Searching opens everything that matches. Builds with more than 10
modules start closed.

**Gradle's task groups** (Gradle only: Maven has no task groups). Once Gradle has listed a build's tasks, they sit in
their groups, under Tasks (or the build, when it has no modules) and under each module, as IntelliJ shows them: `build`, `build setup`, `help`, `other`,
`verification`… sorted by name, each with its number of tasks. Gradle puts the tasks without a group in `other`.

- Groups start closed. Two buttons left of ↻, in the All tab, open or close every build, Tasks and group, also those
  that show later. Closing also closes the modules. Opening opens no module, as that fetches its tasks, but an opened
  build loads its tasks [as when you open it](#loading-gradles-tasks). Everything stays as you left it while the panel
  is open.
- A search shows the groups that match, open, with the number of matches. The buttons wait for the end of the search.
- Until Gradle has listed the tasks, the basic ones from the build files stay in one list, and so do a module's tasks
  when they are all in one group.

What a click runs, which the row's tooltip says too:

| | On the build | On a module |
| --- | --- | --- |
| Gradle task | `gradlew build`: every module that has it | `gradlew :app:build` |
| Maven phase | `mvnw test`: every module | `mvnw -pl app -am test`: the module, and those it needs |
| Maven goal | `mvnw -pl api,app flyway:migrate`: the modules that have it | `mvnw -pl app flyway:migrate` |

### Loading Gradle's tasks

Only Gradle knows every task of a build. The plugin asks it when the panel shows the build open in the All tab, opened by
you or by the button that opens all, when an agent asks for the tasks, and again when the build files changed. A search
opens builds too, but loads none.

> **This runs the repository's own code without a click**: its `gradlew`, `settings.gradle` and build scripts, with the
> environment variables of your shell. The same goes for the branches and worktrees you open. Turn
> **Gradle: List tasks automatically** off before you open a repository you do not trust: Gradle is then only asked when
> you click **List all tasks**.

The build's header says where it is, also when the build is closed:

| Header | Meaning |
| --- | --- |
| `loads when opened` | Gradle was not asked yet |
| `waiting to load…` | Another build comes first, or the build files changed less than 5 seconds ago. **Load now** puts it first |
| a spinner, `Loading tasks…` | Gradle is listing the tasks |
| `out of date` | The build files changed since |
| `task listing failed` | The build shows Gradle's error |

- The basic tasks, or those of the last list, stay there to click until the new list arrives.
- While you search, a line above the results says how many builds are not loaded yet. **Load them** does it.
- After a failure, Gradle is not asked again until you click **Try again** or the build files change, not even after a
  restart of Orca. **Stop loading this build automatically** is for that build in all worktrees of the project;
  **Load automatically** on the build takes it back.
- Maven is never asked without a click, as its **List all goals** downloads plugins.

### Maven's phases and goals

- The rows are the phases people start (`clean`, `validate`, `compile`, `test`, `package`, `verify`, `install`, `site` and
  `deploy`), then the goals of the plugins that the poms name. Completion knows the other phases too.
- **A goal runs in its module alone**, as the modules it needs rarely have that goal. Maven takes those from your local
  repository, as you last installed them. A command of your own can do both: `install -DskipTests && spring-boot:run`,
  saved from the module.
- A module that only a profile has runs with that profile: `mvnw -Pe2e -pl e2e -am verify`.
- An execution that no phase runs has a row of its own, such as `exec:java@seed`.
- The rows are not grouped, as Maven has no task groups. Grouping the goals by plugin could come later.

### Your own commands

**+ New command** on a build opens an editor for a command line and its name:

```text
Name     Reset DB and run
Command  :app:flywayClean :app:flywayMigrate && :app:bootRun

Name     Rebuild and run
Command  -pl app -am install -DskipTests && -pl app spring-boot:run
```

- **Completion.** Part of a name is enough: `app mig` finds `:app:flywayMigrate`, and `boot run` finds `spring-boot:run`.
  After Maven's `-pl` and `-P` come the modules and the profiles. <kbd>Tab</kbd> or <kbd>Enter</kbd> puts the suggestion
  in, <kbd>↑</kbd> <kbd>↓</kbd> choose another, <kbd>Esc</kbd> hides them. Gradle's tasks are those it listed for this
  build, else for the same build in another worktree, else the basic ones from the build files.
- **`>_` on a module** opens the same editor for that module. There, `clean` means `:app:clean` with Gradle, and
  `-pl app clean` with Maven.
- **Steps.** Each side of `&&` is a run of its own, started only once the one before succeeded. Tasks of a single
  Gradle run have no certain order: with `org.gradle.parallel`, Gradle may start one before another that it should wait for.
  Options such as `-x test` or `-DskipTests` belong to their step.
- **One test of a Maven module**: `test -Dtest=PriceTest`. The modules it needs have no such test, which would fail them:
  the plugin adds the option that allows it.
- **Save** lists the command under *My commands* on top of its build and pins it, so it shows in the Frequent tab of every
  worktree of the project. Unpinning only takes it out of that tab. ✎ changes it, from either tab.
- **Run once** runs the line without keeping or counting it. The ☆ of its row in the Running tab saves it later.

A command runs in one terminal. Its row and the status bar say which step is on (`2/2 bootRun`), and one notification
follows at the end, which names the step that failed. ⟳ starts again from the first step, with the command as it is now.

### Your own scripts

**+ New script** on **My scripts**, above the builds, keeps any command of your shell under a name:

```text
Name     Start the DB
Command  docker compose up -d db

Name     Stop the server
Command  server-stop.bat
```

- A script runs in a terminal of its own, from the worktree's folder, which the editor shows. Write it as you would in that
  terminal: **Terminal: Shell syntax** says which shell it is.
- The rest is as for a command of your own: ▶ ■ ⟳, run counts, notifications, the status bar, and all worktrees of the
  project share it. A new one is pinned, so it shows in the Frequent tab.
- `&&` is your shell's own here: the panel names no steps. A script has no commands before or after it, as it can chain
  them itself, but **Run options…** gives it environment variables, Spring profiles and **Keeps running**.
- They only come from what you type here: the plugin looks for none, so no `package.json` or `Makefile`.
- They show where there is a Gradle or Maven build.

### Run options

**Run options…** (─●─) on a row, a task or a command of your own, opens what runs around the task, and what its app
gets:

```text
Before                 docker compose up -d db
After                  docker compose down
[x] Also when it fails or is stopped
Environment variables  DB_URL=jdbc:postgresql://localhost/shop
                       JAVA_HOME=C:\Java\jdk-21
Spring profiles        dev,local
JVM options            -Xmx1g -Dfeature.x=on
Program arguments      --server.port=8081
[x] Keeps running until it is stopped, such as a server
```

Any field can stay empty. Both commands and all options empty with the box unticked, or **Remove**, takes them away.

**Keeps running.** Tick it for what runs until you stop it: a server, `bootRun`, a script that starts Tomcat. An agent
that starts it gets its answer after 5 seconds, enough to see it fail at once, instead of waiting for an end that never
comes, and `task_status` answers at once for it. Nothing else changes for you: ■, ⟳, notifications and the after command
work as before. Scripts have it too, and the row's tooltip says so.

**Before and after.**

- **Before** runs first. If it fails, the task does not start.
- **After** runs once the task succeeded. With **Also when it fails or is stopped**, it runs every time: after a failure,
  after a before command that failed, and after Ctrl+C or ■.
- Both run in the task's terminal, from the worktree's folder, which is not the build's when the build is in a subfolder.
  The editor shows that folder, so that you can write paths from there.
  Write them as you would in that terminal: **Terminal: Shell syntax** says which shell it is.
- The row and the status bar say which one runs: `before · docker compose up -d db`. A row with run options shows ─●─ next
  to its name, and its tooltip gives the whole command and every option.
- The task's own exit code says whether it failed. A failed after command is told apart: at the end of the row
  (`✓ 2m 13s · after ✗ exit 1`).
- Each of the three has its own notification when it ends, with the time it took: `✅ bootRun · before`, `✅ bootRun`,
  `✅ bootRun · after`. With **Only failures**, only those that failed. What you stop with Ctrl+C or ■ stays silent, but
  the after command that follows it is told.
- ■ on a task whose after command runs every time types Ctrl+C in its terminal, waits for the after command to end
  (30 seconds at most), then closes the terminal. ⟳ does the same before it starts the task again. A terminal you close
  yourself may not leave the after command time to run.

**The app's options.** Nothing depends on a task's name: each option goes where every task that starts a JVM finds it, the
app (`bootRun`, `run`, `spring-boot:run`) and its tests alike. A command of several steps gives them to each step.

- **Environment variables** and **Spring profiles** (as `SPRING_PROFILES_ACTIVE`) are set in the run's terminal, before
  anything runs: the before and after commands see them too. They work with any tool and task, and `JAVA_HOME` there
  changes the Java the run uses.
- **Gradle**: JVM options and program arguments go through an init script of the plugin (`-I`), which adds them to every
  task that starts a JVM, as IntelliJ does, without a change to the build files. They come after what the build files
  set, so yours count when both say something, such as `-Xmx`. Arguments go to `JavaExec` tasks only, such as `bootRun`
  and `run`: tests have none.
- **Maven**: JVM options go to `spring-boot:run` as `-Dspring-boot.run.jvmArguments`, and to the tests as `-DargLine`,
  after what the poms already give `argLine`, which `-DargLine` would replace. Program arguments go as
  `-Dspring-boot.run.arguments` and `-Dexec.args`.
- When the poms would not let JVM options through, they go through `JAVA_TOOL_OPTIONS` instead, which every JVM reads,
  Maven's own too, and each prints `Picked up JAVA_TOOL_OPTIONS`. The editor says when, and why: a pom gives Surefire,
  Failsafe or Spring Boot an `argLine` or `jvmArguments` of its own (one that names `${argLine}` lets them through, not
  `@{argLine}`), JaCoCo puts its agent in `argLine`, or the modules have different ones.
- A plugin configured in a pom with arguments of its own (`<arguments>`) keeps them: Maven gives the pom's precedence.
  The same goes for `exec:java`, which runs in Maven's own JVM: JVM options do not reach it.
- **Scripts** have environment variables and Spring profiles only: they set them in the script's terminal.
- The values are typed into the run's terminal, where they show, and kept with the run options. They show in tooltips
  and in the editor. Agents see neither the options nor the values: what they read of a run's output starts after the
  line the plugin typed. When the plugin cannot tell where that line ends, such as after a restart of Orca and a change
  of the options, they get no output of that run.
- **In PowerShell**, a value cannot have both a double quote and one of `& | < > ^`: Windows cannot pass it on to
  `gradlew.bat` or `mvnw.cmd`, so the task does not start, and says so.
- The options of Gradle's or Maven's own JVM (`org.gradle.jvmargs`, `MAVEN_OPTS`) are no app options: they stay in
  **Extra arguments**, or the environment.

They belong to the project, like pins: set once, they apply in all its worktrees. A command typed to run once has none.
They only come from what you type here: no file of a repository can add a command to a click. Gradle and Maven alike,
except where said.

### Agent mode

The agents that Orca starts can run what the panel runs, from their chat. There is nothing to set up, and
**Agents: Let agents run tasks** turns it off:

| You ask | It runs |
| --- | --- |
| "Run the orders tests" | `:orders:test` |
| "Clean, then build orders and billing" | `clean && :orders:build :billing:build` |
| "Reset DB and run" | your command of that name |
| "Restart the app" | the `:orders:bootRun` that is running, again |
| "Stop the server, then deploy orders" | your script of that name, then `:orders:deploy` |

- **Start a new agent** after you install or update the plugin, or change that setting: one that was already there may not
  see the tools. A `claude` you type in a terminal yourself does not get them.
- Their runs are like yours: a terminal of their own, the run options, notifications, run counts and ■. A
  small robot next to the name marks them. They run in the agent's worktree, and Orca stays where you are.
  With **Agents: Show the Running tab when an agent starts a run** on (off by default), the panel shows its Running tab
  when an agent of the worktree you are in starts or restarts something. It stays as it is while you are using it, or
  while a breakpoint keeps a thread paused, and a closed panel stays closed. Your own runs never change the tab.
- The agent gets the exit code, the time it took, the step that failed and the end of the output: 60 lines at most, and
  10 with the test counts when the run succeeded, as little of it matters then. `task_output` reads the rest.
  **Starting something waits 45 seconds at most**: a quick build ends within it, and a server, which never ends, is seen
  starting. The agent is then told that it still runs. For a long build, `task_status` waits for the end: Claude Code
  waits however long it takes, and sees how it goes every 20 seconds meanwhile. Other agents can give up a call after
  a minute, so `task_status` answers them after 45 seconds too, and they can ask again.
  **What keeps running until it is stopped is not waited for**: a row you ticked **Keeps running** in its
  [run options](#run-options), or one the agent starts with `background`, such as a server it knows. The answer comes
  after 5 seconds, once it started, and `task_status` answers at once for a row you ticked.
  **Ask an agent to run a build in the background**, such as "run the tests in the background", and it does not wait
  for it either: it gets its answer once the build started and goes on, and `task_status` waits for the end when it
  needs the result, before it says that something works. An agent does this only when you ask for it.
- **When a run fails, the agent reads what went wrong first**: the failed tests, at most 20, each with its message and the
  lines of its stack in your code; the compile errors, as `file:line: message`; Gradle's *What went wrong* or Maven's
  `[ERROR]` lines. Then the last 30 lines. It is asked to tell you what failed, to propose a fix, and to change code
  only once you agree, unless you already asked it for a fix.
- A task that runs already is not started twice.
- **Names are exact.** The agent looks yours up from your words, but one that does not exist starts nothing: it gets the
  closest ones. Only those with the most of its words: "deploy orders server" leaves out the other tasks of `orders`.
- **An agent gets every task.** A Gradle build that was never listed, or whose build files changed, is listed when an
  agent asks for the tasks, and the agent waits for it: the tasks a module gets from a shared script are only known
  then. As that can take a minute, a notification tells you, and the agent is asked to tell you why it took a while. With **Gradle: List tasks automatically** off, it gets those of the build files, and a task at the root of the
  build comes with how to run it in one module: Gradle runs a task without a module in every module that has it.
- **Your runs stay yours.** An agent can restart one, and a notification tells you (unless they are set to **Never**). It
  can only stop what an agent started. A run of an agent that you restart becomes yours.
- They run tasks, with their options, and your commands and scripts, by their name; no other shell commands. They cannot
  add or change what you saved, nor give a script arguments.
- Gradle and Maven alike.

**Only through the plugin.** Agents also run Gradle and Maven on their own, in their shell, to check what they changed:
`./gradlew :orders:test --tests "*PriceTest" 2>&1 | tail -30`. Turn on **Agents: Run Gradle and Maven only through the
plugin**, off by default, and those runs go through the plugin too:

- Agents are asked to run every Gradle and Maven command with the plugin's tools, their own tests, compiles and
  dependency reports too. The shell stays for what the plugin cannot do the same: variables set before the command, a
  build that the panel does not list, a command that does more than run the build.
- **Claude Code's shell calls are refused** when the plugin could run them, with the call to make instead: `run_task`
  with `{"task": ":orders:test --tests *PriceTest", "build": "."}`. A pipe to `grep` or `tail`, or a file, is refused
  too: the answer gives the failed tests and compile errors, and **`task_output`** searches the rest of the output. Other
  agents are only asked: Orca does not let plugins stop their calls.
- **An agent's run closes its terminal once it ended**, passed or failed: no pile of terminals. Its row stays in the
  Running tab with how it ended, and × takes it off; a new run of the same task takes its place. A run that does not end,
  such as a server, keeps its terminal until it is stopped. A run of yours that an agent restarted stays yours, and open.
- The last 2000 lines of such a run stay in memory for 30 minutes, for `task_output`: never saved or logged.

**Ask an agent to fix.** A Gradle or Maven run of yours that failed has a robot button on its row. A click starts a new
agent in that worktree, **Agents: Agent that fixes a failed run** (Claude Code by default), with the name of the run and
what failed: the failed tests, the compile errors and what Gradle or Maven says went wrong, or the end of its output.
It is asked to find why, to propose a fix, and to wait for your go before it changes any code. The prompt names the run,
not its command line, which can hold the values of its run options. The plugin never starts an agent without a click.

> **An agent starts tasks without a click**, and they run the repository's own code. The agent, and so the service behind
> it, gets the end of their output, with any secret they print. Turn **Agents: Let agents run tasks** off if you do not
> want that.

### Debugging

The **Debug** tab connects to a Java app that runs on this computer, stops it at a line and shows what its variables hold.

![A Java file stopped at a breakpoint, with the popup of a variable pointed at, next to the Debug tab with its variables and its stack](resources/debugger.png)

<a id="start-a-task-in-debug"></a>**Start a task in debug.** Click the bug next to ▶ of a Gradle or Maven task, or of a
command of yours. Then add breakpoints as in step 3 below, before or while it runs.

- Before the task starts, the debugger listens on a free port of this computer. Each JVM the task starts connects to it: the
  app (`bootRun`, `run`, `spring-boot:run`) and its tests alike, those of several modules too. You choose no port, and none
  is ever taken.
- Each JVM waits at its start until its breakpoints are set, then goes on: code that runs while the app starts stops too.
- The Debug tab shows the task as *waiting for its JVM* until the first one connects. Then each JVM is an app of its own, by
  the task's name (`:orders:bootRun`, `test · shop`), the next ones `(2)`, `(3)`. Its red square disconnects it, and it goes on.
- While it runs, the row shows a bug and the port. ⟳ starts it again in debug, on the same port when it is free. ▶ runs it
  without the debugger.
- A task that succeeds without starting a JVM of its own, such as `build`, says so: a notification, and a line in the Debug
  tab.
- The option goes where [run options](#run-options) put JVM options, after those of the build: Gradle's init script, or
  Maven's `-DargLine` and `-Dspring-boot.run.jvmArguments`. When the poms do not let those through, it goes through
  `JAVA_TOOL_OPTIONS`: Maven's own JVM then connects too, and shows as one more app. Only then does `exec:java`, which
  runs in Maven's JVM, stop.
- A JVM that starts while nothing listens, such as one of a task started before Orca closed, ends at once: Java prints
  `connect failed`. Once Orca is back, the debugger listens again on the run's port.
- **Scripts** cannot start in debug: Gradle or Maven do not start their JVMs. Give their `java` the option that
  **New connection** shows, as below.
- Agents do not start tasks in debug. One that restarts a run in debug restarts it in debug, and gets no access to the
  debugger.

Gradle and Maven alike.

**Or connect to an app you started yourself:**

1. Start the app with a debug port:

   | App | How |
   | --- | --- |
   | Gradle `bootRun`, `run`, `test` | add `--debug-jvm`: port 5005. It waits until you connect |
   | Tomcat | `catalina jpda start`: port 8000 |
   | Any other | `java` with the option that **New connection** shows, for the port you type: **Copy** takes it |

2. In the Debug tab, **New connection**: a name and the port. Then click its green bug to connect. The red square disconnects, and
   the app goes on. Several apps can be connected at once: see [Several apps](#several-apps). To stop in code that runs while the
   app starts, tick **Wait for the debugger at startup**: it changes the option to copy, and the app then waits until you connect.
3. In the Debug tab, type the name of a class. Enter completes it, and Enter again opens its file: click next to a line number to add a
   breakpoint. When you know the line, type it too, such as `UserService:42`. For a Java file that is already open, click the pen
   (**Debug**) at the top right of its tab.
4. When a thread gets there, the file opens in the Debug view with the line marked, and the panel opens on its Debug tab,
   with the variables and the stack. **Debugger: Show the Debug tab when a breakpoint stops** turns the panel's part off.

The plugin only connects to this computer, as a debug port has no password. For an app elsewhere, bring its port here:

- **Docker**: publish the port with `-p 127.0.0.1:5005:5005`, and in the container write `address=*:5005` in the option (`address=5005` on Java 8)
- **A server**: `ssh -L 5005:localhost:5005 <server>`

From there: resume, step over, into or out, open a variable to see what it holds, or click a line of the stack. **Turn off
and resume** turns off the breakpoint and lets go every thread it paused, for when it stops too often.

**The Debug view** shows a Java file, read only, in the font of Orca's editor. Files still open in Orca's own editor: the Debug
view is the pen at the top right of their tab, and what the debugger opens.

- Click next to a line number to add a breakpoint, and again to remove it. Right-click the dot to turn it off, or to pause the
  whole app.
- **Point at a name** while a thread is paused in that file: after a moment, a popup shows its type and value, and an object
  opens in it, as in the Debug tab. A name after dots reads the whole chain: `total` in `order.total` shows `order.total`.
  Locals show only in the method that is paused, on the lines where they live and once they have a value; the fields of
  the paused object and the static ones of its class show anywhere in the file. It only reads: a method name shows
  nothing, and no method is called, nor `items[0]`. **Debugger: Hover delay (ms)** sets the moment, 400 by default.
- **Edit** sets Orca's editor to the same line; then click `<>` (**Source**), next to the pen. Orca lets no plugin make that switch.
- Orca does not tell a plugin which file a view shows. It is found by its text, package and class, in the worktree you are in.

**Keys**, in the Debug tab and the Debug view, once you clicked in one of them:

| Key | Does |
| --- | --- |
| `F8` | step over |
| `F7` | step into |
| `Shift+F8` | step out |
| `F9` | resume |

For the rest of Orca, the same four are commands, **Debugger: Step over** and so on. They come without a key, as Orca turns off
both plugins when two of them have the same one: give them one under **Plugins** in Orca's shortcut settings, such as `Ctrl+F8`.

**Breakpoints**

- A breakpoint pauses the **thread** that gets there, and the rest of the app goes on. Click **thread** to pause the
  **whole app** instead.
- A full dot is a breakpoint that can stop. A ring is one that cannot yet: the app has not loaded its class, or no code runs
  on that line. Click the dot in the Debug tab to turn it off or on.
- The crossed dot above the list **mutes** all breakpoints of the worktree: nothing stops until you click it again, and each one
  stays on or off as it was. What is paused stays paused. It is forgotten when Orca closes. The bin removes them all, on a second
  click.
- Connections are shared by the worktrees of a project. Breakpoints belong to one worktree, as a line is another one on
  another branch, and are forgotten once the worktree is deleted. An app stays with the worktree it was connected from.
  When you are in another one that has breakpoints, and no app is connected from there, the tab says that those do not
  stop, and **Use … instead** moves every connected app there without a new connection. If that worktree is of another
  project, the connections are saved in that project too.
- **Connect from the worktree the app was started or deployed from.** Otherwise its lines are those of other code. The tab says so
  when the file does not have the variables of the running class; a smaller difference goes unnoticed.
- When you look at another worktree, a stop only sends a notification: Orca does not move you, and the panel stays as it
  is. Another one comes when a thread is still paused after a minute. Nothing resumes by itself.
- A breakpoint that stops in the worktree you are in opens the panel on its Debug tab, even when Orca's sidebar was closed
  or showed another panel. The end of a step (F8, F7…) does not: you are at the debugger already. Orca decides where the
  keyboard goes.
- When you disconnect, or Orca closes, the app drops the breakpoints and goes on.
- It only reads: it never changes a value or runs code of yours. Agents have no access to it.

<a id="several-apps"></a>**Several apps**, such as one that is deployed to two servers, or two that call each other:

- Give each its own connection and port, and click the green bug of each. Each has its own red square.
- You set a breakpoint once: it stops every app connected from its worktree. Its dot is full once one of them can stop there.
- What is paused is in one list, with the name of the app. Click a line to see its variables and its stack; the steps are for
  that thread.
- When you step over a call to another app that has a breakpoint on the way, that app is shown first. Resume it, and you are back
  after the call.

What it cannot do: evaluate an expression, stop on a condition or an exception, change a value or reload code. Orca's
editor has no place for a plugin's breakpoints, hence the Debug view. An app takes one debugger at a time: disconnect it here
to use your IDE's. Only Java files are found, not Kotlin ones.

### Frequent and Running: one section per worktree

The worktree you are in comes first, then the others of the same project. Worktrees of other projects show only
while one of their tasks runs, or has ended and still has its terminal.

Under each worktree come your scripts, with no heading, then each build in the All tab's order, with its icon, name
and tool; only those that hold a row show. A build has its rows in one list, shorter than the All tab: no Tasks, modules or task
groups, as a module's task says its module in its name (`:orders:test`, or `test @ orders` with Maven). As the build
says where a row runs, the grey text only shows the steps of a command, saved or typed to run once.

In a build, Frequent lists what runs, then the pinned tasks, then the most used ones; Running lists the newest run
first. Builds open and close as in the All tab: each tab keeps its own, for each worktree, while the panel is open, and
everything starts open. A search keeps the builds, with only the rows that match, all open.

- Pins and run counts belong to the project: pin a task once and it shows in all its worktrees, new ones included.
- Rows only act through their buttons, as the same task is listed several times. The buttons name the worktree.
- A task started in another worktree runs there without taking you to it; `>_` does.
- A task shows wherever its module exists, even before you asked that worktree's Gradle for its tasks.

### Status bar

The ▶ in Orca's status bar opens the panel on the Frequent tab (in about a second: Orca has no plugin call for it,
so the plugin runs `orca plugin open`). While tasks run, it shows which. It turns red when a task failed, until
you click it. **General: Show in status bar** hides it, always or while nothing runs.

The same action is in Orca's **Search everything** as **Show frequent tasks**.

### Build times (experiment)

With **Gradle: Track build times** on, the Frequent tab ends with a line such as `Builds: you 18m today · 42m in 7 days`.
Click it for the times by worktree. **Gradle: Days of build times** sets how far back it goes: 2 to 14 days, as Gradle
deletes its logs after 14.

- It counts the Gradle builds of the project you are in, wherever they were started: panel, terminal or IDE. Builds that
  Claude Code ran are shown apart. Maven keeps no such logs.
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
| Agents: Let agents run tasks | Agents that Orca starts can list and run the tasks, commands and scripts of their worktree, and read the end of a run's output: see [Agent mode](#agent-mode) | on |
| Agents: Agent that fixes a failed run | The agent that **Ask an agent to fix** starts, on a failed run of yours: Claude Code, Codex, Gemini CLI, GitHub Copilot CLI, Cursor CLI or OpenCode | Claude Code |
| Agents: Show the Running tab when an agent starts a run | The panel shows its Running tab when an agent of the worktree you are in starts or restarts a run; not while you are using the panel or a thread is paused, and a closed panel stays closed | off |
| Agents: Run Gradle and Maven only through the plugin | Agents are asked to run every Gradle and Maven command through the plugin, Claude Code's shell calls to them are refused, and their runs close their terminal once they ended: see [Only through the plugin](#agent-mode) | off |
| Gradle: Distribution | `Wrapper (gradlew)` or `Local installation` | `Wrapper` |
| Gradle: Local installation | Gradle home folder or `gradle` executable; empty = `gradle` from the PATH | empty |
| Gradle: Extra arguments | Added to every run and task listing, e.g. `--offline` | empty |
| Gradle: List tasks automatically | Ask Gradle for every task of a build when the panel shows it open or an agent asks for the tasks, and again when its build files changed. This runs the build's own code without a click. Off: only with **List all tasks** | on |
| Gradle: Compare build files by content | Build files count as changed when their content did, not only their modification time: switching to a branch and back then asks nothing | off |
| Gradle: Track build times | Show how long this project's builds took, at the end of the Frequent tab | off |
| Gradle: Days of build times | How many days they go back, today included (2 to 14) | 7 |
| Maven: Distribution | `Wrapper (mvnw)` or `Local installation` | `Wrapper` |
| Maven: Local installation | Maven home folder, or an executable: `mvn`, or `mvnd`, the Maven Daemon; empty = `mvn` from the PATH | empty |
| Maven: Extra arguments | Added to every run, e.g. `-T1C` | empty |
| Maven: Build needed modules | Phases run on one module also run on the modules it needs (`-am`) | on |
| Debugger: Show the Debug tab when a breakpoint stops | Opens the panel on its Debug tab when a breakpoint pauses an app connected from the worktree you are in, for every connection and task in debug | on |
| Debugger: Hover delay (ms) | How long the pointer rests on a name in the Debug view before its value shows, from 100 to 3000 | 400 |
| Terminal: Shell syntax | The shell of your terminals, `POSIX` (bash, zsh, Git Bash) or `PowerShell`: commands are typed for it, and task listings use its variables | `POSIX` |
| General: Notify when a task finishes | `Always`, `Only failures` or `Never` | `Always` |
| General: Show in status bar | `Always`, `Only while a task runs` or `Never` | `Always` |
| General: Folder scan depth | Folder levels below the workspace root searched for builds (0 = root only, max 4) | `2` |
| General: Frequently run count | Most used tasks in each section of the Frequent tab, pinned ones excluded (max 20) | `5` |
| General: Palette | The panel's colours: `Orca`, those of Orca's theme, or `IDEA`, grey and blue near those of IntelliJ IDEA, with a light and a dark version that follow Orca's | `Orca` |

Extra arguments are quoted for your shell: only values with spaces need quotes, as in `"-Dnote=two words"`.

## 🔬 How it works

**Finding Gradle builds.** A folder with `settings.gradle(.kts)` is a build. Its modules come from `include`
(folders below it: `a:b` is `a/b`) and `includeFlat` (folders next to it), and those folders are never
listed again as builds of their own. When the settings compute their includes in code, sub-folders (two
levels) with a build file are listed instead. A lone `build.gradle(.kts)` that no build includes is a
build without modules.

**Finding Maven builds.** A `pom.xml` that no other one lists as its module is a build. Its modules come from `<modules>`
(`<subprojects>` with Maven 4), those of profiles included.

Folders such as `build`, `out`, `target`, `node_modules` and hidden ones are never searched.

**Finding Gradle's tasks.** A new build first shows basic tasks, read from its build files: `assemble`, `build`, `check`,
`clean`, `test`, `bootRun` / `run` when the Spring Boot / `application` plugin is applied, and tasks declared
with `tasks.register(...)` / `task x` in the build file, `gradle/*.gradle` and `buildSrc`. **List all tasks** runs
`gradlew tasks --all --console=plain -q` in the background (in the build folder, stopped after 5 minutes); the result
is kept. ↻ on the build asks Gradle again. If Gradle fails, its error shows on the build, next to **Try again**.

**Loading them by itself.** With **Gradle: List tasks automatically** on, the panel names the builds it shows open, and
the worker does the same as **List all tasks** for those without a list, or whose build files changed since. An agent's
`list_tasks` does the same for the Gradle builds of its worktree, at once, and waits for them; so does a `run_task` with a
name it does not find.

- One build at a time, so that a workspace with many builds does not start many Gradle daemons. A click goes first. When
  you go to another worktree, those still waiting are dropped.
- The build files are the settings and build files of all modules, `gradle.properties`, `gradle/libs.versions.toml`,
  `gradle/*.gradle` and the build file of `buildSrc`. They must be still for 5 seconds, so that a branch switch or a
  series of edits asks once.
- The plugin does not watch them: it looks when you switch workspace or branch, when terminals open or close, and when
  you click ↻.
- A build that writes its own build files would look changed after every listing: after the second time in a row, the
  plugin takes them as they are.

**Finding Maven's goals.** The plugin reads the poms as Maven does, parents included, and then what each plugin says of
itself in its jar, in Maven's local repository. Maven does not run for that. A plugin that was never downloaded has
nothing to read: the build says so, and **List all goals** has Maven download what is missing, in the background
(`mvnw -B -q org.apache.maven.plugins:maven-dependency-plugin:resolve-plugins`, stopped after 5 minutes).

The local repository is the one named by `-Dmaven.repo.local` in **Maven: Extra arguments**, else by Maven's
`settings.xml`, else `~/.m2/repository`. From `settings.xml`, only `<localRepository>` is read.

**Which Gradle, which Maven.** By default the build's wrapper: the `gradlew` or `mvnw` in the build's folder, else the
nearest one in a parent folder up to the workspace root. Commands run from the build folder:
`cd <build> && ./gradlew :module:task` (PowerShell: `Set-Location -LiteralPath '<build>'; .\gradlew.bat :module:task`).
With **Distribution** set to *Local installation*, or for a build without a wrapper, the plugin uses the
**Local installation** of that tool, or `gradle` / `mvn` from the PATH.

**Finding Java.** Tasks run in your terminals, with all that your shell sets up. Listing tasks and **List all goals**
run outside of them, but with the same environment variables: the plugin starts your shell in the background, as a
terminal does, and reads its `PATH`, `JAVA_HOME` and the rest from it. A Java that works in your terminals is found there
too. On Windows that is Git Bash or PowerShell, whichever **Terminal: Shell syntax** names, elsewhere your login shell.

**Knowing when a run ends.** Orca does not tell plugins when a terminal's command ends, so the line typed into the
terminal saves the command's exit code to a small file when it ends, however it ends:

```sh
( trap 'echo $? >| <cache>/runs/<id>' EXIT; trap 'exit 130' INT TERM HUP; cd <build> && ./gradlew build )
```

With commands [before and after](#run-options) it, the line runs the before command first, and the after
command in the EXIT trap, before it saves the codes of both: the task's alone says whether it failed. Each runs through
`eval`, so that a typo fails that command alone. During the after command, Ctrl+C only stops that command.

The environment variables of [run options](#run-options) are exported in the subshell, before anything runs, so that they
end with the run. PowerShell sets them with `$env:NAME = '…'`, in the run's own terminal, as PowerShell 5 has no way to
set them for one command.

PowerShell does the same with `try { … } finally { … }`, and runs a hook as a script block. While tasks run, the worker
looks for their files once a second; nothing is read from your terminals for that. Between the steps of a command, the line also
writes how many are done to `<id>.step`, and there too when the before or the after command starts, with the
task's exit code.

- Ctrl+C marks the run as stopped, and closing its terminal removes it: neither is notified. An after
  command that runs after Ctrl+C is.
- Runs go on being followed when Orca restarts. Those that ended meanwhile are marked without a notification.
- A finished run stays listed until you close its terminal; ⟳ runs it again.

**Counting tests.** When a Gradle or Maven run ends, the worker looks for the JUnit XML reports it wrote: the
`TEST-*.xml` files under the build, in `build/test-results/` for Gradle and in `target/surefire-reports/` and
`target/failsafe-reports/` for Maven, modified since the run started. Whatever the task, as long as it ran tests: a test
task that was up to date wrote nothing, and shows no count. Only the numbers are kept with the run. What failed, the
messages and the stacks, stays in memory for an agent's answers, for the last 20 runs, and is never saved or logged.

**Reaching agents.** Orca starts a small script for each of its agents, an MCP server, which passes what the agent asks on
to the plugin's worker. The worker listens on `127.0.0.1` only, on a port and with a token that are new at each start. While
the setting is off, agents get no tools, and calls are refused. The output of a run is read from its terminal only to answer
the agent that asked, and never saved or logged.

**Refusing shell calls.** The plugin hooks the tool calls of the agents in Orca's terminals (`agent.tool.before`). With
**Agents: Run Gradle and Maven only through the plugin** on, a shell command made only of `cd`, calls to `gradlew`,
`gradle`, `mvnw` or `mvn`, and programs that read their output (`grep`, `tail`...) is checked: when its build is one the
panel lists, and `run_task` would take its tasks and options, the call is refused with the `run_task` call to make. Claude
Code waits for that answer; other agents do not. Everything else goes on as usual, and nothing is checked while the
setting is off.

**Debugging.** The worker speaks the JVM's own debug protocol (JDWP) with the app, on `127.0.0.1` only. For a task in debug,
it listens there on a free port, and each JVM of the task connects to it (`server=n`), then waits until its breakpoints are set
(`suspend=y`). The port is kept with the run, not the values of the run options. Git lists the Java
files of the worktree. To find the class of `OrderService.java`, its package is read from the file, and the file of a line of the
stack is found by its package and name. What the variables hold stays in memory while the thread is paused, and is never saved
or logged.

**Files it keeps.** In your user cache folder (`%LOCALAPPDATA%`, `~/Library/Caches` or `~/.cache`), under
`orca-jvm-build-runner`: `runs/` holds the exit codes and steps, deleted once the run ended, and `tasks/` what Gradle or
Maven answered, one file per build, deleted after 90 days, and `agent/` the script for agents, with the port and the token.
`gradle/` holds the init script for [run options](#run-options), written again at each start.
When Gradle failed, only that it did is kept, not what it printed. You can delete the folder at any time: Gradle's tasks are then listed anew.

## 🔐 Permissions

| Capability | Why the plugin needs it |
| --- | --- |
| `workspace:read` | Find the worktrees and their folders; list terminals to know which runs are still alive |
| `workspace:write` | Go to a task's terminal |
| `terminal:send` | Open a terminal that runs the task, and close it on stop or restart; type Ctrl+C in it first when its after command runs every time |
| `terminal:read` | Give an agent the end of the output of a run it asked about. Never used while **Agents: Let agents run tasks** is off |
| `agent:launch` | Start an agent in a worktree when you click **Ask an agent to fix** on a failed run, never otherwise |
| `notifications:show` | Tell you when a task, or a command before or after it, finished, when an agent restarted a run of yours, and when the debugger paused your app |
| `storage:own` | Keep runs, run counts, pins, your commands and scripts, the run options of tasks, the builds not to load automatically, and the connections and breakpoints of the debugger |
| `settings:own` | Read the settings above |

With Node on your machine, the worker reads the build files of your workspaces and, for Maven, the poms and plugins of its
local repository. It runs Gradle itself to list the tasks of the builds you open in the panel, or that an agent asks
about, without a click unless you turn **Gradle: List tasks automatically** off. It runs Maven itself only when you click **List all goals**. It then
starts your shell to read your environment variables, as Orca hands few of them to plugins, and passes them on to
Gradle or Maven. They can hold secrets, such as a token for a private repository, so they stay in memory and are never
saved or logged. It runs Orca's own command line when you click its status bar item, and to open a file while you
debug. It runs Git to list your Java files once you use the Debug tab. With **Gradle: Track build times**
on, it also reads Gradle's logs, and keeps only the time, the folder and who started a build, in memory. The plugin sends
nothing over the network: with **Agents: Let agents run tasks** on, it answers
agents on this computer, and what they then do with a run's output is up to them. Gradle and Maven may download what your
build needs, as they do on the command line.

## 🗺️ Limitations

- **Remote (SSH) workspaces** are not supported yet: the worker can only read files on the machine running Orca.
- Only tasks started from the panel, or by an agent through the plugin, appear in the Running tab.
- **Maven profiles** that a JDK, an operating system or a file turns on count as off: the goals that only they bring have
  no rows. You can still type them in a command.

## 🛠️ Development

No build step: Orca loads the TypeScript files as they are.

```sh
git clone https://github.com/jvm-builds/orca-jvm-build-runner.git && cd orca-jvm-build-runner
orca plugin dev load .       # prints a fingerprint: run it again with --approve <fingerprint>
orca plugin types .          # typings, then: npx -p typescript@7.1.2 tsc -p .
orca plugin test . --json    # unit tests: core logic, worker, panel store and view
orca plugin validate . --json
```

Orca reloads the plugin on every save; code edits do not need a new approval.

After a change to the panel's look, redraw the pictures of `resources/` with `sh scripts/pictures/make.sh` (Git Bash on
Windows). It needs Node and Edge, Chrome or Chromium, and draws them with the plugin's own views and sample data.

```text
orca-plugin.json          manifest: panel, status bar item, settings, agents' MCP server, capabilities
CHANGELOG.md              what each version changed; new changes go under Unreleased
.github/workflows/
  check.yml               the tests, types and manifest of each push and pull request, on Linux and Windows
  release.yml             makes a release: checks, version, changelog, tag, GitHub Release page
src/
  worker.ts               Node worker: answers the panel, notifies, and puts the services together
  protocol.ts             typed requests and events between panel and worker
  services/               the worker's side effects
    scan.ts               the builds of the workspace
    task-lists.ts         what Gradle or Maven answered when asked for every task
    listing-queue.ts      which Gradle builds are asked, one at a time
    manual-builds.ts      the builds not to load automatically, kept once per project
    tool-env.ts           the environment variables they get for that
    maven-repository.ts   Maven's local repository: poms and plugins
    jar.ts                reads one file out of a jar
    launcher.ts           starts, stops and restarts runs, for the panel and for agents
    runs.ts               follows runs until they end or their terminal is closed
    test-reports.ts       finds the JUnit reports a run wrote
    exit-files.ts         the files exit codes are saved to
    favorites.ts          pins and run counts, kept once per project
    commands.ts           the saved commands and scripts, kept once per project
    hooks.ts              the run options of tasks, kept once per project
    gradle-init.ts        the Gradle init script that gives JVM options and arguments to the tasks that start a JVM
    agent-server.ts       how agents reach the plugin: a local server, and the script Orca starts for each
    agent-tools.ts        the tools agents get: list, run, restart, stop, output and status; the shell calls they replace
    kept-output.ts        the output of agents' runs whose terminal was closed, for 30 minutes
    safe-search.ts        an agent's search with a regular expression, given up when it takes too long
    command-help.ts       what the command editor knows of a build's tasks
    build-logs.ts         reads the logs of Gradle's daemons
    workspace.ts          the worktrees, the focused one, their terminals
    orca-cli.ts           opens the plugin's panel and Debug view, and files at a line
    debugger.ts           the debugger's connections and breakpoints, the runs in debug it listens for, and what is paused
    debug-session.ts      a debugger attached to one app: breakpoints, steps, variables
    jdwp-connection.ts    the connection to the debug port of a JVM, or of a JVM to the port the debugger listens on
    java-files.ts         the Java files of a worktree
    cell.ts               one stored value, held in memory and saved in order
    cache-dir.ts, settings.ts
  core/                   logic shared by worker and panel
    gradle.ts             finds Gradle's builds, modules and tasks
    maven.ts              finds Maven's builds, modules and goals
    maven-words.ts        Maven's phases, and the options that say where they run
    build.ts              what both kinds of build have in common, as the panel's nodes
    tools.ts              names, programs and options of both tools
    build-command.ts      command lines and quoting
    command-line.ts       reads a typed command: steps, tasks, options
    complete.ts           completion and notes for the command editor
    build-log.ts          finds builds in Gradle's logs
    build-times.ts        how long they took, by day and worktree
    run-status.ts         how a run ended, where it is, notification text
    hooks.ts              the line typed into the terminal: commands before and after the task, variables, scripts, saving the exit code
    run-options.ts        the app's options: environment variables, Spring profiles, JVM options, arguments, and where each goes
    scripts.ts            the node that holds the scripts of a worktree
    runnables.ts          what an agent can run by its name, and the closest names
    shell-builds.ts       the Gradle and Maven calls in an agent's shell command
    run-report.ts         what an agent is told about a run, with the end of its output
    test-results.ts       reads the JUnit reports: counts, failed tests, their messages and stacks
    build-errors.ts       what a failed build says: compile errors, Gradle's What went wrong, Maven's errors
    mcp.ts                the messages agents speak
    status-item.ts        what the status bar shows
    sections.ts           the Frequent and Running tabs: a section per worktree, and its builds
    worktrees.ts          keys shared by the worktrees of a project
    runner-state.ts       run counts and pins
    filter.ts             search, and what one answer to the panel carries
    xml.ts                a small XML reader, for poms
    jdwp.ts               the messages of the JVM's debug protocol
    debug.ts              what the Debug tab shows, and its texts
    debug-keys.ts         the debugger's keys
    java-files.ts         from a typed class to a file, and from the stack back to it
    languages.ts          the languages the debugger knows: endings and keywords
    highlight.ts          colours for code
    hover.ts              the chain of names pointed at in the Debug view, and the locals of a line
    source-id.ts          finds the file a Debug view shows
    folders.ts, node-fs.ts, tool-run.ts, types.ts
  code/                   the Debug view of a file
    index.html, code.css  markup and styles
    view.ts               code, breakpoints and the hover popup → HTML (pure, escaped)
    main.ts               clicks in the margin, the menu, keys, scrolling and pointing at names
  panel/
    index.html, panel.css markup and styles: Orca's theme variables and the plugin's own colours for a state, or the IDEA
                          palette, one set for light themes and one for dark
    palette.ts            the setting General: Palette
    view.ts               state → HTML (pure, escaped): the tabs and the All tab, with Gradle's task groups
    sections-view.ts      the Frequent and Running tabs: each worktree's rows, by build
    times-view.ts         the line with the build times
    debug-view.ts         the Debug tab
    debug-box.ts          draws its two forms: a breakpoint, a connection
    store.ts              panel state and actions (no DOM)
    editor.ts             the command editor's state and actions (no DOM)
    editor-box.ts         draws the command editor and reads its keys
    hooks-box.ts          draws the run options editor of a row
    focus.ts              gives the keyboard's focus back after a paint (no DOM)
    main.ts               wires the store, DOM events and Orca events
    html.ts, icons.ts
  fixtures/               sample builds and helpers for the tests
scripts/release/          what the release workflow runs
  release.ts              the next version, the changelog and the manifest of a release (pure)
  prepare.ts              writes them into the working tree, for the workflow
scripts/pictures/         draws the pictures of resources/
  make.sh                 bundles the scripts below, opens their pages in a headless browser, saves the PNGs
  cover.ts                the cover of the plugin page
  screenshots.ts          the README's three tabs: dark, light and the IDEA palette
  debugger.ts             a Debug view and the Debug tab, stopped at a breakpoint, with the popup of a name
```

## 🙏 Where it comes from

JVM Build Runner started from [**Workspace Script Runner**](https://github.com/duknd/orca-workspace-script-runner) by
[duknd](https://github.com/duknd), whose commits open this repository's history. The panel, its look and the way it runs
things in terminals are theirs. Their plugin runs `package.json` scripts; the two work side by side.

## 📄 License

[MIT](LICENSE) © duknd (Nguyễn Đăng Đức) and Olivier Jacquemart

Gradle is a registered trademark of Gradle, Inc. Apache Maven and Maven are trademarks of The Apache Software Foundation.
Java is a registered trademark of Oracle and/or its affiliates. This plugin is an independent project, neither made nor
endorsed by any of them.
