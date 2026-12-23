# Changelog

What changed for the person who uses the plugin, version by version. Each change adds its lines under *Unreleased*; a
release moves them under its version.

## Unreleased

## 0.12.0 (2026-12-23)

- A finished run says how many tests passed and failed, such as `✓ 214 ✗ 2`, with the skipped ones in its tooltip. The
  numbers come from the JUnit reports that Gradle and Maven write, whatever the task.
- When a run an agent started fails, the agent reads first the failed tests, with their message and where in your code,
  the compile errors and what Gradle or Maven says went wrong, then the last 30 lines. It is asked to propose a fix and
  to change code only once you agree, unless you already asked it for one.
- A setting "Agents: Run Gradle and Maven only through the plugin", off by default. On, agents are asked to run every
  Gradle and Maven command through the plugin, their own tests and compiles too, and Claude Code's shell calls that the
  plugin could run are refused, with the call to make instead. Their runs close their terminal once they ended; the row
  stays, and × takes it off.
- Agents can read more of a run's output with a new tool, task_output: the lines that match a search, or a range.
- Ask an agent to fix: a Gradle or Maven run of yours that failed has a robot button, which starts an agent in that
  worktree with what failed, asked to propose a fix and to wait for your go before it changes code. The setting "Agents:
  Agent that fixes a failed run" chooses which one, Claude Code by default.
- Claude Code waits for the end of a long run with a single task_status, however long, instead of asking again every 45
  seconds, and sees how it goes meanwhile. Starting something still answers after 45 seconds at most, so a server, which
  never ends, does not hold the agent.
- An agent that asks for the tasks has Gradle list a build that was never listed, or whose build files changed, and
  waits for it: it gets the tasks a module has from a shared script, by their full path. A notification tells you, as
  it can take a minute. With "Gradle: List tasks automatically" off, a task at the root of a build comes with how to run
  it in one module.
- An agent's search for a task gives only those with the most of its words, and a module that is one of them comes
  before one whose name only starts with it.
- When a run an agent started succeeds, it gets its test counts and the last 10 lines, not 60: fewer tokens.
- Run options have a box "Keeps running until it is stopped, such as a server", for tasks, commands and scripts. An agent
  that starts such a row gets its answer after 5 seconds, once it started, and task_status answers at once for it. An
  agent can start something in the background itself, such as a server it knows.
- A line typed to run once, yours or an agent's, has a ☆ in the Running tab: it saves the line as a command named
  after it, pinned in the Frequent tab. The same line kept twice is one command.
- The values of run options never reach an agent. Long ones, or several, could be at the start of the output it read.
  When the plugin cannot tell the typed line from the output, the agent gets no output, and is told why.
- With Gradle, your JVM options and program arguments come after those of the build files, and so does what
  connects a task to the debugger: a `jvmArgs = [...]`, `args = [...]` or `maxHeapSize` in a build file took them away.
- In PowerShell, a `&`, `|`, `<`, `>` or `^` in an option, such as `--url=http://localhost/?a=1&b=2`, goes to Gradle or
  Maven as it is: Windows ran what followed it as a command. One with a double quote too is refused, with the reason.
- Tasks and modules that come after a pattern such as `'**/*.xml'` in a Gradle build file are found.
- Very large projects: the panel no longer misses a change of the runs, and a list too long for Orca is cut, and says
  so.
- Debugger: a thread that is paused always shows in the Debug tab, also when its variables cannot be read or the app did
  not let it go on, and one that cannot go on no longer keeps the others paused. A stop shows at once in a big project.
- Breakpoints of a deleted worktree are forgotten.
- The keyboard's focus stays where it was in the panel when a run starts or ends.
- An agent that runs a task you are starting at that moment gets that run, not "It did not start". A search of its own
  in an output that would take too long is given up, instead of holding the plugin.
- Accented letters in what Gradle and Maven print when they list tasks are never garbled.
- Agents get the state and the output of a run faster in big projects, and looking at the other worktrees no longer
  holds the panel.
- Ask an agent to run a build in the background, such as "run the tests in the background", and it goes on once the
  build started, then waits for its end before it says that something works. It was told the build keeps running until
  it is stopped, like a server, and could forget its result.
- A setting "Agents: Show the Running tab when an agent starts a run", off by default. On, the panel shows its Running
  tab when an agent of the worktree you are in starts or restarts something; not while you are using the panel or a
  thread is paused, and a closed panel stays closed. Your own runs never change the tab.
- Point at a name in the Debug view while a thread is paused in that file, and a popup shows its type and value, as in
  IntelliJ: a local of the paused method, a field, a static field, or a chain such as `order.total`. An object opens in
  it. It only reads: no method is called. A setting "Debugger: Hover delay (ms)" sets how long the pointer rests, 400 by
  default.

## 0.11.0 (2026-12-21)

- A breakpoint that stops an app connected from the worktree you are in opens the panel on its Debug tab, even when the
  sidebar was closed or showed another panel; the end of a step does not. The setting "Debugger: Show the Debug tab when
  a breakpoint stops", on by default, turns it off.
- Start a task in debug: a bug next to ▶ of every Gradle or Maven task, and of your commands. The debugger listens on a
  free port of this computer, and each JVM the task starts connects to it, the app and its tests alike, those of
  several modules too. Each one waits at its start until its breakpoints are set.
- A run in debug shows a bug and its port. The Debug tab shows it as waiting for its JVM, then each JVM as an app of its
  own, by the task's name. ⟳ starts it again in debug, on the same port; ▶ runs it without the debugger.
- A task in debug that succeeds without starting a JVM of its own says that there was nothing to debug.
- Maven: the debug option goes where JVM options go, -DargLine and Spring Boot's jvmArguments, or JAVA_TOOL_OPTIONS when
  the poms do not let those through; Maven's own JVM then connects too.
- Frequent and Running list each worktree's rows by build, as the All tab orders them: the scripts first, with no
  heading, then each build with its icon, name and tool, and its rows in one list. A module's task says its module in
  its name, as before.
- The grey text after a name no longer repeats the build or the module: it only shows the steps of a command.
- The builds of Frequent and Running open and close, each tab on its own, while the panel is open. A search keeps them,
  with only the rows that match.
- Run options… (─●─) on every row, tasks, commands and scripts alike, in place of Before / after…: the commands before
  and after a task, and now what its app gets, as IntelliJ's run configurations have it: environment variables (one
  NAME=value a line), Spring profiles, JVM options and program arguments.
- Variables and profiles (as SPRING_PROFILES_ACTIVE) are set in the run's terminal, so the commands before and after see
  them too. They work with any tool and task.
- Gradle: JVM options and arguments go to every task that starts a JVM, bootRun, run and the tests, through an init
  script of the plugin, without a change to the build files. Arguments only go to tasks such as bootRun and run.
- Maven: JVM options go to spring-boot:run, and to the tests as -DargLine, after what the poms already give argLine.
  Arguments go as -Dspring-boot.run.arguments and -Dexec.args.
- When the poms would not let JVM options through (an argLine or jvmArguments of their own, @{argLine}, JaCoCo, modules
  with different ones), they go through JAVA_TOOL_OPTIONS, and the editor says why.
- Scripts get environment variables and Spring profiles.
- The values show in the editor and the tooltips, and are typed into the run's terminal. Agents see neither the options
  nor their values.
- The output an agent gets no longer starts with a piece of the typed command when the terminal cuts the run's id in two,
  or puts the end of a PowerShell line on a row of its own.

## 0.10.1 (2026-12-18)

- With General: Palette set to Orca, the panel has the colours of 0.9.0 again, in light and dark themes: teal for a task
  that runs or passed, red for one that failed, a cyan ❚❚ while it runs, and icons in the text's colour.
- The palette IDEA keeps the colours of 0.10.0.
- The cover and the debugger picture show the look of 0.10.
- scripts/pictures/make.sh redraws all the pictures from the plugin's own views and sample data, with Node and a headless
  Edge, Chrome or Chromium.

## 0.10.0 (2026-12-18)

- Denser rows and headers, in all four tabs and the forms.
- A task shows a gear until it runs, a command or script of your own its >_, and Gradle's task groups a folder.
- A task's name turns green while it runs and stays green once it passed, or turns red once it failed, in every tab,
  until its terminal is closed. Its icon shows the same: ❚❚, then ✓, ✗, or ■ when it was stopped.
- Every colour reads well in light and dark themes: those of a run, a breakpoint, a pin or a paused app have a light
  version of their own.
- New setting General: Palette: Orca, the colours of Orca's theme (the default), or IDEA, grey and blue near those of
  IntelliJ IDEA, in light and dark. The panel changes at once.
- The README and the plugin's page have new pictures, in dark and light, and with the palette IDEA.

## 0.9.0 (2026-12-17)

- Debug a running Java app from the panel: connect to its debug port, set breakpoints next to the lines of a Java file,
  and look at the variables and the stack of what is paused.
- Several apps can be connected at once, such as one that is deployed to two servers. A breakpoint is set once, and stops
  every app connected from its worktree.
- What is paused in any of them is in one list, with the name of the app. Disconnecting one leaves the others as they are.
- A connection can be added while an app is connected.
- The form of a connection shows the option to start the app with, for the port you type, with a Copy button.
- "Wait for the debugger at startup" changes that option, to stop in code that runs while the app starts.
- A green bug connects and a red square disconnects, in place of the buttons with text.
- The README says how to debug an app in Docker, or on a server through SSH.
- The panel has the name of the plugin: its icon no longer says it twice.
- The README and the plugin's page have a picture of the debugger, and the others show the new Debug tab.

## 0.8.0 (2026-12-16)

- "My scripts", above the builds, keeps any command of the person's shell under a name, such as one that starts or stops
  a server. It runs in a terminal of its own, from the worktree's folder, which the editor shows.
- Scripts are run, stopped, restarted, pinned, counted and notified as tasks are, and all worktrees of the project share
  them. They have no commands before or after them, and show where there is a Gradle or Maven build.
- They only come from what the person types: the plugin looks for none in the repository.
- Agents can run scripts by their name. They cannot add or change one, nor give it arguments.
- "Agents: Let agents run tasks" is now on by default. Turned off, agents get no tools.
- Agents are told to use the plugin to list tasks too, and how many there are in all.
- In a narrow terminal, the output an agent gets no longer starts with a piece of the typed command.
- New cover and screenshot, and the README presents agent mode.

## 0.7.0 (2026-12-16)

- With "Agents: Let agents run tasks" on, the agents that Orca starts can list, run, restart and stop the tasks and
  saved commands of their worktree. The setting is off by default, and an agent started before it was turned on may not
  see the change.
- Their runs are like those of a click: a terminal of their own, the commands before and after, notifications, run
  counts and the stop button. A small robot marks them in the panel. Orca stays where the person is.
- The agent gets the exit code, the time it took, the step that failed and the end of the output. After 45 seconds it is
  told that the task still runs, and can ask again. A task that runs already is not started twice.
- Only an exact name, or a line of known tasks, starts something. Anything else gets the closest names. Agents cannot
  run other shell commands, nor change what the person saved.
- An agent can restart a run of the person, who gets a notification, but only stop those an agent started.
- The output is read only to answer the agent that asked, and never saved or logged. This needs a new permission,
  "terminal:read", so the update has to be approved.
- In PowerShell, a typographic quote in a command no longer ends the quoted text around it.

## 0.6.0 (2026-12-15)

- A task, a goal or a saved command can have a command to run before it and one to run after it, in the same terminal,
  from the worktree's folder, which the editor shows. They belong to the project, as pins do, so all its worktrees
  share them.
- When the command before fails, the task does not start.
- The command after runs when the task succeeds. With "Also when it fails or is stopped", it runs every time: after a
  failure, a failed command before, Ctrl+C or the stop button.
- With that box ticked, the stop button types Ctrl+C and waits for the command after, 30 seconds at most, before it
  closes the terminal. Other tasks stop at once, as before.
- Each of the three has its own notification when it ends, with the time it took; with "Only failures", only those that
  failed. What is stopped stays silent, but the command after that follows it is told.
- The Running tab and the status bar say which of the three runs or failed. A failed command after does not hide that
  the task itself succeeded.

## 0.5.0 (2026-12-14)

- Once Gradle has listed a build's tasks, they are grouped as in IntelliJ: by Gradle's group, in lowercase and in
  alphabetical order, with the tasks of no group under "other". Each group shows its count and starts closed; what is
  opened or closed is kept while the panel is open. A list with a single group stays flat, so tasks read from the build
  files, before a listing, look as before. Maven is not grouped.
- In a build with modules, the tasks of the whole build sit in a "Tasks" node, before the modules. It starts open.
- The rows no longer repeat the group. Rows of the whole build still say in which modules a task runs.
- A search shows only the groups with a match, open, with the number of matches. The Tasks node shows only with a match.
- Two buttons left of refresh, in the All tab only: one opens every build, Tasks node and group, the other closes
  everything, modules included. They also apply to builds and groups shown later. Opening loads the tasks of the builds
  that are due, as opening them by hand does; no module is opened, as that reads its tasks. Both wait while a search is
  on.
- New screenshot and cover.

## 0.4.0 (2026-12-11)

- A Gradle build's tasks load once the panel shows it open, and again when its build files changed and were still for
  5 seconds. One build at a time; what the person clicks goes first.
- This runs the repository's own code without a click. "Gradle: List tasks automatically" is on by default; off, only
  "List all tasks" asks Gradle, as before. Maven is still only asked by a click.
- The build's header says whether its tasks load when opened, wait or load, also while it is closed. A search says which
  builds are not loaded yet. New tasks do not move what is on screen.
- After a failure nothing is retried until the person asks or the build files change, not even after a restart. Loading
  can be stopped for one build, in all worktrees of its project.
- "Gradle: Compare build files by content", off by default: a branch switch and back then asks nothing.

## 0.3.0 (2026-12-10)

- Orca starts every notification with the plugin's key: it is now jvm-builds.runner instead of
  jvm-builds.jvm-build-runner.
- For Orca this is another plugin: pins, settings and saved commands start empty, and the old one has to be removed.
- The panel is found by the plugin's name too, as others may use the same id.

## 0.2.2 (2026-12-10)

- "List all tasks" and "List all goals" now run with the variables of the person's own shell, PATH and JAVA_HOME among
  them: Git Bash or PowerShell on Windows, the login shell elsewhere. Version 0.2.1 only worked around it, with the
  JAVA_HOME of Windows.
- The shell is asked once, and again after a failure.
- A failed listing is no longer saved, so an old error does not come back after an update or a restart. The error now has
  a "Try again" button.
- A process is only stopped while it still runs: its id could be that of another one by then.
- The repository moved to https://github.com/jvm-builds/orca-jvm-build-runner.

## 0.2.1 (2026-12-10)

- "List all tasks" and "List all goals" failed with "JAVA_HOME is not set" when java was not on the PATH Orca was started
  with. Those variables Orca leaves out are now read from Windows. Tasks themselves run in terminals and always had them.
- When Gradle or Maven still finds no Java, the error says where to set it.

## 0.2.0 (2026-12-10)

- Every pom.xml that no other one lists as its module is a build, with its modules (those of profiles included), the
  phases people start and the goals of the plugins its poms name.
- Goals are read from the poms and from the plugins in Maven's local repository: Maven does not run for that. "List all
  goals" has it download the plugins that are missing.
- A phase run on one module also builds the modules it needs, unless "Maven: Build needed modules" is off. A goal only
  runs in the modules that have it.
- Commands of your own take Maven's phases and goals, with completion for the modules after -pl and the profiles after -P.
- Maven has its own distribution, local installation and extra arguments. Those of both tools are now quoted for the shell.

## 0.1.0 (2026-12-10)

It was Workspace Script Runner by duknd with Gradle added; from here on it is only about builds.

- New name, id (jvm-build-runner), icon, cover, screenshot and README. The licence keeps duknd's notice.
- package.json scripts are gone, with their setting: duknd's plugin runs those, and the two work side by side.
- Every task starts on the first click.
- The cache folder is orca-jvm-build-runner.
