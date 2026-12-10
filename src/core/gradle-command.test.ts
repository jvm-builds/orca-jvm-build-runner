import { assert, test } from 'orca/testing'
import { argQuote, buildGradleCommand, gradleProgram, gradleTasksCommand, powershellQuote, shellQuote } from './gradle-command'

test('quotes paths and names that need it', () => {
  assert.equal(shellQuote('/home/me/app'), '/home/me/app')
  assert.equal(shellQuote('/home/me/my app'), "'/home/me/my app'")
  assert.equal(shellQuote("it's"), "'it'\\''s'")
  assert.equal(powershellQuote("C:/it's"), "'C:/it''s'")
})

test('Gradle commands: the wrapper by default, from the build folder', () => {
  const own = gradleProgram('C:/repo/ShopServer', 'wrapper', '', false)
  assert.equal(buildGradleCommand('C:/repo/ShopServer', own, [':app:clean :app:build']), 'cd C:/repo/ShopServer && ./gradlew :app:clean :app:build')
  assert.equal(buildGradleCommand('C:/repo/ShopServer', own, [':app:test'], 'powershell'), "Set-Location -LiteralPath 'C:/repo/ShopServer' -ErrorAction Stop; .\\gradlew.bat :app:test")
  const parent = gradleProgram('C:/repo', 'wrapper', '', false)
  assert.equal(buildGradleCommand('C:/repo/sub', parent, ['build'], 'posix', '--offline'), 'cd C:/repo/sub && C:/repo/gradlew build --offline')
  assert.equal(buildGradleCommand('C:/repo/sub', parent, ['build'], 'powershell'), "Set-Location -LiteralPath 'C:/repo/sub' -ErrorAction Stop; & 'C:/repo/gradlew.bat' build")
  assert.equal(buildGradleCommand('/a b', gradleProgram('/a b', 'wrapper', '', false), ['build']), "cd '/a b' && ./gradlew build")
})

test('Gradle commands: the local installation when chosen or when there is no wrapper', () => {
  assert.deepEqual(gradleProgram(null, 'wrapper', '', false), { kind: 'local', path: '', home: false })
  const home = gradleProgram('C:/repo', 'local', 'C:\\tools\\gradle-8.14\\', true)
  assert.equal(buildGradleCommand('C:/repo', home, ['build']), 'cd C:/repo && C:/tools/gradle-8.14/bin/gradle build')
  assert.equal(buildGradleCommand('C:/repo', home, ['build'], 'powershell'), "Set-Location -LiteralPath 'C:/repo' -ErrorAction Stop; & 'C:/tools/gradle-8.14/bin/gradle.bat' build")
  assert.equal(buildGradleCommand('/r', gradleProgram(null, 'local', '', false), ['test']), 'cd /r && gradle test')
})

test('Gradle commands of several steps: each starts once the one before succeeded, and says so', () => {
  const own = gradleProgram('/r', 'wrapper', '', false)
  const steps = [':a:seedDB', ':a:deploy', ':b:check']
  assert.equal(
    buildGradleCommand('/r', own, steps, 'posix', '--offline', '/cache/runs/a1.step'),
    'cd /r && ./gradlew :a:seedDB --offline && echo 1 >| /cache/runs/a1.step && ./gradlew :a:deploy --offline && echo 2 >| /cache/runs/a1.step && ./gradlew :b:check --offline'
  )
  assert.equal(
    buildGradleCommand('/r', own, steps, 'powershell', '', "C:/o'b/a1.step"),
    "Set-Location -LiteralPath '/r' -ErrorAction Stop; .\\gradlew.bat :a:seedDB; if ($LASTEXITCODE -eq 0) { [IO.File]::WriteAllText('C:/o''b/a1.step', '1'); " +
      ".\\gradlew.bat :a:deploy; if ($LASTEXITCODE -eq 0) { [IO.File]::WriteAllText('C:/o''b/a1.step', '2'); .\\gradlew.bat :b:check } }"
  )
  assert.equal(buildGradleCommand('/r', own, steps.slice(1)), 'cd /r && ./gradlew :a:deploy && ./gradlew :b:check')
})

test('PowerShell: an option with a dot is quoted, as it would be cut in two', () => {
  const quote = argQuote('powershell')
  assert.deepEqual(['-Dorg.gradle.parallel=false', '-x', '--offline', ':a.b:c', 'a b'].map(quote), ["'-Dorg.gradle.parallel=false'", '-x', '--offline', ':a.b:c', "'a b'"])
})

test('lists tasks with the same program and extra arguments', () => {
  const own = gradleProgram('C:/repo/ShopServer', 'wrapper', '', false)
  assert.equal(gradleTasksCommand(own, true, '--offline'), '"C:\\repo\\ShopServer\\gradlew.bat" tasks --all --console=plain -q --offline')
  assert.equal(gradleTasksCommand(own, false), 'C:/repo/ShopServer/gradlew tasks --all --console=plain -q')
  assert.equal(gradleTasksCommand(gradleProgram(null, 'local', '', false), true), 'gradle tasks --all --console=plain -q')
})

test('a task name cannot add commands to the line, in either shell', () => {
  const name = "x'; calc; '"
  assert.equal(argQuote('posix')(name), String.raw`'x'\''; calc; '\'''`)
  assert.equal(argQuote('powershell')(name), "'x''; calc; '''")
  assert.equal(argQuote('powershell')(':app:test'), ':app:test')
})
