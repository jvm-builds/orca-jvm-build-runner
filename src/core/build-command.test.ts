import { assert, test } from 'orca/testing'
import { argQuote, buildCommand, listCommand, powershellQuote, programLabel, programOf, shellQuote } from './build-command'

test('quotes paths and names that need it', () => {
  assert.equal(shellQuote('/home/me/app'), '/home/me/app')
  assert.equal(shellQuote('/home/me/my app'), "'/home/me/my app'")
  assert.equal(shellQuote("it's"), "'it'\\''s'")
  assert.equal(powershellQuote("C:/it's"), "'C:/it''s'")
})

test('the wrapper by default, from the build folder', () => {
  const own = programOf('gradle', 'C:/repo/ShopServer', 'wrapper', '', false)
  assert.equal(buildCommand('C:/repo/ShopServer', own, [[':app:clean', ':app:build']]), 'cd C:/repo/ShopServer && ./gradlew :app:clean :app:build')
  assert.equal(buildCommand('C:/repo/ShopServer', own, [[':app:test']], 'powershell'), "Set-Location -LiteralPath 'C:/repo/ShopServer' -ErrorAction Stop; .\\gradlew.bat :app:test")
  const parent = programOf('gradle', 'C:/repo', 'wrapper', '', false)
  assert.equal(buildCommand('C:/repo/sub', parent, [['build']], 'posix', ['--offline']), 'cd C:/repo/sub && C:/repo/gradlew build --offline')
  assert.equal(buildCommand('C:/repo/sub', parent, [['build']], 'powershell'), "Set-Location -LiteralPath 'C:/repo/sub' -ErrorAction Stop; & 'C:/repo/gradlew.bat' build")
  assert.equal(buildCommand('/a b', programOf('gradle', '/a b', 'wrapper', '', false), [['build']]), "cd '/a b' && ./gradlew build")

  const maven = programOf('maven', 'C:/shop', 'wrapper', '', false)
  assert.equal(buildCommand('C:/shop', maven, [['-pl', 'app', '-am', 'test']], 'posix', ['-o']), 'cd C:/shop && ./mvnw -pl app -am test -o')
  assert.equal(buildCommand('C:/shop', maven, [['test']], 'powershell'), "Set-Location -LiteralPath 'C:/shop' -ErrorAction Stop; .\\mvnw.cmd test")
  assert.equal(programLabel(maven), 'mvnw')
})

test('the local installation when chosen or when there is no wrapper', () => {
  assert.deepEqual(programOf('gradle', null, 'wrapper', '', false), { tool: 'gradle', kind: 'local', path: '', home: false })
  const home = programOf('gradle', 'C:/repo', 'local', 'C:\\tools\\gradle-8.14\\', true)
  assert.equal(buildCommand('C:/repo', home, [['build']]), 'cd C:/repo && C:/tools/gradle-8.14/bin/gradle build')
  assert.equal(buildCommand('C:/repo', home, [['build']], 'powershell'), "Set-Location -LiteralPath 'C:/repo' -ErrorAction Stop; & 'C:/tools/gradle-8.14/bin/gradle.bat' build")
  assert.equal(buildCommand('/r', programOf('gradle', null, 'local', '', false), [['test']]), 'cd /r && gradle test')

  assert.equal(buildCommand('/r', programOf('maven', null, 'wrapper', '', false), [['test']]), 'cd /r && mvn test')
  const maven = programOf('maven', 'C:/r', 'local', 'C:/tools/maven', true)
  assert.equal(buildCommand('C:/r', maven, [['test']], 'powershell'), "Set-Location -LiteralPath 'C:/r' -ErrorAction Stop; & 'C:/tools/maven/bin/mvn.cmd' test")
  assert.equal(buildCommand('/r', programOf('maven', '/r', 'local', '/opt/mvnd/bin/mvnd', false), [['test']]), 'cd /r && /opt/mvnd/bin/mvnd test', 'an executable')
  assert.equal(programLabel(maven), 'mvn')
})

test('several steps: each starts once the one before succeeded, and says so', () => {
  const own = programOf('gradle', '/r', 'wrapper', '', false)
  const steps = [[':a:seedDB'], [':a:deploy'], [':b:check']]
  assert.equal(
    buildCommand('/r', own, steps, 'posix', ['--offline'], '/cache/runs/a1.step'),
    'cd /r && ./gradlew :a:seedDB --offline && echo 1 >| /cache/runs/a1.step && ./gradlew :a:deploy --offline && echo 2 >| /cache/runs/a1.step && ./gradlew :b:check --offline'
  )
  assert.equal(
    buildCommand('/r', own, steps, 'powershell', [], "C:/o'b/a1.step"),
    "Set-Location -LiteralPath '/r' -ErrorAction Stop; .\\gradlew.bat :a:seedDB; if ($LASTEXITCODE -eq 0) { [IO.File]::WriteAllText('C:/o''b/a1.step', '1'); " +
      ".\\gradlew.bat :a:deploy; if ($LASTEXITCODE -eq 0) { [IO.File]::WriteAllText('C:/o''b/a1.step', '2'); .\\gradlew.bat :b:check } }"
  )
  assert.equal(buildCommand('/r', own, steps.slice(1)), 'cd /r && ./gradlew :a:deploy && ./gradlew :b:check')
})

test('PowerShell: an option with a dot is quoted, as it would be cut in two, and so is a list', () => {
  const quote = argQuote('powershell')
  assert.deepEqual(['-Dorg.gradle.parallel=false', '-x', '--offline', ':a.b:c', 'a b'].map(quote), ["'-Dorg.gradle.parallel=false'", '-x', '--offline', ':a.b:c', "'a b'"])
  assert.deepEqual(['-pl', 'libs,libs/stock', 'exec:java@seed', '-DskipTests'].map(quote), ['-pl', "'libs,libs/stock'", "'exec:java@seed'", '-DskipTests'])
})

test('lists tasks with the same program and extra arguments', () => {
  const own = programOf('gradle', 'C:/repo/ShopServer', 'wrapper', '', false)
  assert.equal(listCommand(own, true, ['--offline']), '"C:\\repo\\ShopServer\\gradlew.bat" tasks --all --console=plain -q --offline')
  assert.equal(listCommand(own, false), 'C:/repo/ShopServer/gradlew tasks --all --console=plain -q')
  assert.equal(listCommand(programOf('gradle', null, 'local', '', false), true), 'gradle tasks --all --console=plain -q')

  const maven = programOf('maven', '/shop', 'wrapper', '', false)
  const download = '/shop/mvnw -B -q org.apache.maven.plugins:maven-dependency-plugin:resolve-plugins -DexcludeTransitive=true'
  assert.equal(listCommand(maven, false, ['-s', 'team.xml']), `${download} -s team.xml`)
  assert.equal(listCommand(maven, false, [], ['e2e', 'x & calc']), `${download} -Pe2e`, 'a profile name cannot add commands')
})

test('extra arguments are quoted for the shell that reads them', () => {
  const maven = programOf('maven', '/r', 'wrapper', '', false)
  const extra = ['-Dmaven.test.skip=true', '-Dnote=a b']
  assert.equal(buildCommand('/r', maven, [['package']], 'posix', extra), "cd /r && ./mvnw package -Dmaven.test.skip=true '-Dnote=a b'")
  assert.equal(buildCommand('/r', maven, [['package']], 'powershell', extra), "Set-Location -LiteralPath '/r' -ErrorAction Stop; .\\mvnw.cmd package '-Dmaven.test.skip=true' '-Dnote=a b'")
  assert.match(listCommand(maven, true, extra), /^"\\r\\mvnw\.cmd" -B .* -Dmaven\.test\.skip=true "-Dnote=a b"$/)
  assert.match(listCommand(maven, false, extra), /^\/r\/mvnw -B .* -Dmaven\.test\.skip=true '-Dnote=a b'$/)
})

test('a task name cannot add commands to the line, in either shell', () => {
  const name = "x'; calc; '"
  assert.equal(argQuote('posix')(name), String.raw`'x'\''; calc; '\'''`)
  assert.equal(argQuote('powershell')(name), "'x''; calc; '''")
  assert.equal(argQuote('powershell')(':app:test'), ':app:test')
})

test('PowerShell: cmd.exe reads the arguments of a .bat again, and must run nothing of them', () => {
  const quote = argQuote('powershell')
  assert.equal(quote('--url=http://h/?a=1&ver'), `'"--url=http://h/?a=1&ver"'`)
  assert.equal(quote('--tests=A|B\\'), `'"--tests=A|B\\\\"'`, 'a \\ at the end is no escape')
  // PowerShell puts quotes around a space: those of its own are enough.
  assert.equal(quote('--note=a & b'), "'--note=a & b'")
  assert.equal(quote('--rate=50%'), '--rate=50%')
  assert.equal(quote('--json={"a":1}'), `'--json={"a":1}'`)
  assert.throws(() => quote('--json={"a":1}&ver'), /^Error: Windows cannot pass the value of --json on to the build tool: [^1]*$/)
  assert.throws(() => quote('-DargLine=-Da="x&ver" -Db=2'), /Windows cannot pass/)
  // A program that is no .bat gets it as it is.
  const mvnd = programOf('maven', null, 'local', 'C:/mvnd/bin/mvnd.exe', false)
  assert.match(buildCommand('/r', mvnd, [['test', '-Da=b&c']], 'powershell'), /mvnd\.exe' test '-Da=b&c'$/)
  assert.equal(argQuote('posix')('--url=http://h/?a=1&ver'), "'--url=http://h/?a=1&ver'")
})
