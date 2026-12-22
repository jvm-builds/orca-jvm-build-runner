import { assert, test } from 'orca/testing'
import { cleanHooks, cleanScript, hookCommands, hooksText, parseExit, parseProgress, scriptCommand, scriptHooks, terminalLine, type Around } from './hooks'

const plain = (shell: Around['shell'], exitFile = '/cache/runs/a1'): Around => ({ exitFile, stepFile: `${exitFile}.step`, root: '/ws', shell })

test('wraps the command so its exit code is saved, in the shell syntax', () => {
  assert.equal(
    terminalLine('cd /r && ./gradlew build', plain('posix')),
    `( trap 'echo $? >| /cache/runs/a1' EXIT; trap 'exit 130' INT TERM HUP; cd /r && ./gradlew build )`
  )
  assert.equal(
    terminalLine('.\\gradlew.bat build', plain('powershell', 'C:/cache/runs/a1')),
    `& { $code = 130; try { $global:LASTEXITCODE = 0; .\\gradlew.bat build; $code = $LASTEXITCODE } catch { $code = 1; throw } ` +
      `finally { [IO.File]::WriteAllText('C:/cache/runs/a1', "$code") } }`
  )
  // Empty hooks are none.
  assert.equal(terminalLine('x', { ...plain('posix'), hooks: { before: '', after: '', always: true } }), terminalLine('x', plain('posix')))
})

test('quotes an exit file path with spaces and quotes', () => {
  // The trap's argument reads: echo $? >| '/home/o'\''brien x/a1'
  assert.ok(terminalLine('true', plain('posix', "/home/o'brien x/a1")).startsWith(String.raw`( trap 'echo $? >| '\''/home/o'\''\'\'''\''brien x/a1'\''' EXIT;`))
  assert.ok(terminalLine('true', plain('powershell', "C:/o'brien/a1")).includes(`WriteAllText('C:/o''brien/a1'`))
})

test('POSIX: the before command from the worktree, then the task; the after command when it succeeded', () => {
  const line = terminalLine('cd /ws/shop && ./gradlew bootRun', { ...plain('posix'), hooks: { before: 'docker compose up -d db', after: "echo 'done'", always: false } })
  assert.equal(
    line,
    `( trap 'c=$?; trap : INT TERM HUP; a=; if [ $c -eq 0 ]; then echo after $c >> /cache/runs/a1.step; ( cd /ws && eval '\\''echo '\\''\\'\\'''\\''done'\\''\\'\\'''\\'''\\'' ); a=$?; fi; echo $c $a >| /cache/runs/a1' EXIT; ` +
      `trap 'exit 130' INT TERM HUP; echo before >| /cache/runs/a1.step && ( cd /ws && eval 'docker compose up -d db' ) && echo 0 >| /cache/runs/a1.step && cd /ws/shop && ./gradlew bootRun )`
  )
  const always = terminalLine('x', { ...plain('posix'), hooks: { before: '', after: 'docker compose down', always: true } })
  assert.match(always, /^\( trap 'c=\$\?; trap : INT TERM HUP; a=; echo after \$c >> \/cache\/runs\/a1.step; \( cd \/ws && eval '\\''docker compose down'\\'' \); a=\$\?; echo \$c \$a/)
  assert.ok(always.endsWith(`trap 'exit 130' INT TERM HUP; x )`))
})

test('PowerShell: a typo or a failing cmdlet in a hook fails that hook, and the exit file is written', () => {
  const line = terminalLine('Set-Location -LiteralPath C:/ws/shop; .\\gradlew.bat test', { ...plain('powershell'), root: 'C:/ws', hooks: { before: "echo 'up'", after: 'docker compose down', always: true } })
  assert.equal(
    line,
    `& { $code = 130; $after = ''; try { $global:LASTEXITCODE = 0; [IO.File]::WriteAllText('/cache/runs/a1.step', 'before'); Set-Location -LiteralPath 'C:/ws' -ErrorAction Stop; ` +
      `$global:LASTEXITCODE = 0; $hookOk = $false; . ([scriptblock]::Create('echo ''up''' + [Environment]::NewLine + '$hookOk = $?')); ` +
      `$hook = if ($hookOk) { 0 } elseif ($LASTEXITCODE) { $LASTEXITCODE } else { 1 }; ` +
      `if ($hook -ne 0) { $code = $hook } else { [IO.File]::WriteAllText('/cache/runs/a1.step', '0'); Set-Location -LiteralPath C:/ws/shop; .\\gradlew.bat test; $code = $LASTEXITCODE } } ` +
      `catch { $code = 1; throw } finally { [IO.File]::AppendAllText('/cache/runs/a1.step', " after $code"); try { Set-Location -LiteralPath 'C:/ws' -ErrorAction Stop; ` +
      `$global:LASTEXITCODE = 0; $hookOk = $false; . ([scriptblock]::Create('docker compose down' + [Environment]::NewLine + '$hookOk = $?')); ` +
      `$hook = if ($hookOk) { 0 } elseif ($LASTEXITCODE) { $LASTEXITCODE } else { 1 }; $after = " $hook" } catch { $after = ' 1'; $_ | Out-Host }; ` +
      `[IO.File]::WriteAllText('/cache/runs/a1', "$code$after") } }`
  )
  const onSuccess = terminalLine('x', { ...plain('powershell'), hooks: { before: '', after: 'y', always: false } })
  assert.match(onSuccess, /finally \{ if \(\$code -eq 0\) \{ \[IO.File\]::AppendAllText/)
  assert.match(onSuccess, /try \{ \$global:LASTEXITCODE = 0; x; \$code = \$LASTEXITCODE \}/)
})

test('reads exit codes, the after command\'s too, and nothing from a file still being written', () => {
  assert.deepEqual(parseExit('0\n'), { code: 0 })
  assert.deepEqual(parseExit('-1073741510'), { code: -1073741510 })
  assert.deepEqual(parseExit('1 3\n'), { code: 1, after: 3 })
  assert.deepEqual(parseExit('130 \n'), { code: 130 })
  assert.equal(parseExit(''), null)
  assert.equal(parseExit('1 2 3'), null)
})

test('reads where a run is from its step file', () => {
  assert.deepEqual(parseProgress(''), { step: 0, hook: null, skipped: false, begun: false })
  assert.deepEqual(parseProgress('before\n'), { step: 0, hook: 'before', skipped: false, begun: false })
  assert.deepEqual(parseProgress('2\n'), { step: 2, hook: null, skipped: false, begun: true })
  assert.deepEqual(parseProgress('1\nafter 0\n'), { step: 1, hook: 'after', skipped: false, begun: true, code: 0 })
  assert.deepEqual(parseProgress(' after -1073741510'), { step: 0, hook: 'after', skipped: false, begun: true, code: -1073741510 })
  assert.deepEqual(parseProgress('before after 3'), { step: 0, hook: 'after', skipped: true, begun: false, code: 3 })
  assert.equal(parseProgress('0\nafter'), null)
  assert.equal(parseProgress('befo'), null)
})

test('hooks are saved trimmed, on one line; none at all when both are empty', () => {
  assert.deepEqual(cleanHooks({ before: '  docker compose up -d db ', after: '', always: true }), { before: 'docker compose up -d db', after: '', always: false })
  assert.equal(cleanHooks({ before: ' ', after: '', always: false }), null)
  assert.throws(() => cleanHooks({ before: 'a\nb', after: '', always: false }), /one line/)
  assert.throws(() => cleanHooks({ before: '', after: 'x'.repeat(501), always: false }), /at most 500/)
})

test('says what runs around a task', () => {
  assert.deepEqual(hooksText({ before: 'up', after: 'down', always: true }), ['Before: up', 'After, also when it fails or is stopped: down'])
  assert.deepEqual(hooksText({ before: '', after: 'down', always: false }), ['After: down'])
  assert.deepEqual(hooksText(undefined), [])
})

test('a script runs from the worktree, and ends with its own exit code', () => {
  assert.equal(scriptCommand("echo 'up' && db up", '/ws/my shop', 'posix'), String.raw`( cd '/ws/my shop' && eval 'echo '\''up'\'' && db up' )`)
  const line = terminalLine(scriptCommand('db up', 'C:/ws', 'powershell'), plain('powershell'))
  assert.match(line, /Set-Location -LiteralPath 'C:\/ws' -ErrorAction Stop; .*Create\('db up' \+ .*; \$global:LASTEXITCODE = \$hook; \$code = \$LASTEXITCODE/)
  assert.equal(cleanScript('  db up '), 'db up')
  assert.throws(() => cleanScript(' '), /Write the command/)
  assert.throws(() => cleanScript('a\nb'), /one line/)
})

test('variables of the run: exported in the POSIX subshell, set in PowerShell before the hooks', () => {
  const env = [['DB_URL', "jdbc:x?a=b&c='d'"], ['A', 'plain']] as const
  assert.equal(
    terminalLine('./gradlew bootRun', { ...plain('posix'), env }),
    `( trap 'echo $? >| /cache/runs/a1' EXIT; trap 'exit 130' INT TERM HUP; export DB_URL='jdbc:x?a=b&c='\\''d'\\''' A=plain; ./gradlew bootRun )`
  )
  const line = terminalLine('.\\gradlew.bat bootRun', { ...plain('powershell'), env, hooks: { before: 'up', after: '', always: false } })
  assert.ok(line.includes(`try { $global:LASTEXITCODE = 0; $env:DB_URL = 'jdbc:x?a=b&c=''d'''; $env:A = 'plain'; [IO.File]::WriteAllText(`), line)
})

test('saved: options only when set, kept with or without commands; a run keeps the commands alone', () => {
  assert.deepEqual(cleanHooks({ before: '', after: '', always: true, env: [], profiles: ' dev ', jvm: '', args: '' }), { before: '', after: '', always: false, profiles: 'dev' })
  assert.equal(cleanHooks({ before: '', after: '', always: false, env: [], profiles: '', jvm: ' ', args: '' }), null)
  const hooks = { before: 'up', after: '', always: false, jvm: '-Xmx1g' }
  assert.deepEqual(hookCommands(hooks), { before: 'up', after: '', always: false })
  assert.equal(hookCommands({ before: '', after: '', always: false, jvm: '-Xmx1g' }), undefined)
  assert.deepEqual(scriptHooks({ before: 'up', after: 'down', always: true, env: [{ name: 'A', value: '1' }], profiles: 'dev', jvm: '-Xmx1g', args: 'x' }), {
    before: '', after: '', always: false, env: [{ name: 'A', value: '1' }], profiles: 'dev'
  })
  assert.deepEqual(hooksText({ before: 'up', after: '', always: false, profiles: 'dev' }), ['Before: up', 'Spring profiles: dev'])
})

test('keeps running: saved alone too, kept for a script, and said in the tooltip', () => {
  assert.deepEqual(cleanHooks({ before: '', after: '', always: false, keepsRunning: true }), { before: '', after: '', always: false, keepsRunning: true })
  assert.equal(cleanHooks({ before: '', after: '', always: false, keepsRunning: false }), null)
  assert.deepEqual(scriptHooks({ before: 'up', after: '', always: false, keepsRunning: true }), { before: '', after: '', always: false, keepsRunning: true })
  assert.deepEqual(hooksText({ before: '', after: '', always: false, keepsRunning: true }), ['Keeps running: agents do not wait for its end'])
})
