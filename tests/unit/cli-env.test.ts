import { expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { computeCliPathAsync, importLoginShellEnv, loginShellEnvToImport } from '@solus/server/cli-env'

// POSIX login-shell probe: Windows has no login shell to read.
test.skipIf(process.platform === 'win32')('the login-shell PATH probe does not wait on stdin', async () => {
  // WHY: the real probe is an interactive login shell. With stdin left open it
  // sits reading it until the timeout kills it, so the "warm" PATH lost the race
  // with the first RPC every boot, and that RPC paid a synchronous shell on the
  // main thread instead — right under the first transcript page. `cat` stands
  // in for that shell: it exits only when stdin is closed.
  const startedAt = performance.now()
  const path = await computeCliPathAsync(['cat >/dev/null; echo /probe/bin'], 2_000)
  expect(path.split(':')).toContain('/probe/bin')
  expect(performance.now() - startedAt).toBeLessThan(1_000)
})

// POSIX login-shell probe: Windows has no login shell to read.
test.skipIf(process.platform === 'win32')('the PATH probe runs where the server runs: an ES module under Node', () => {
  // WHY: the shipped server is an ES module, where `require` does not exist.
  // Bun defines it anyway, so the tests above cannot see a bare `require`. One
  // in the probe made every CLI version read throw, and a manual update check
  // reported "up to date" and "Update check failed" at the same time.
  const node = Bun.which('node')
  if (!node) throw new Error('This test requires Node.js.')
  const moduleUrl = new URL('../../packages/server/src/cli-env.ts', import.meta.url).href
  const script = `const { computeCliPathAsync } = await import(${JSON.stringify(moduleUrl)}); process.stdout.write(await computeCliPathAsync(['echo /probe/bin'], 2000))`
  const result = Bun.spawnSync([node, '--input-type=module', '-e', script])
  expect(result.stderr.toString()).toBe('')
  expect(result.stdout.toString().split(':')).toContain('/probe/bin')
})

// POSIX login-shell probe: Windows has no login shell to read.
test.skipIf(process.platform === 'win32')('the login shell PATH takes priority on cold and warm launches', () => {
  // WHY: a Dock launch has only a minimal PATH, and the probe exists to find the
  // tools a profile adds. Double-quoted under `/bin/sh -c`, `$PATH` expanded to
  // the launch PATH before zsh started, so the probe echoed back what it had.
  const node = Bun.which('node')
  if (!node) throw new Error('This test requires Node.js.')
  const home = mkdtempSync(join(tmpdir(), 'solus-path-probe-'))
  try {
    // A system profile can replace PATH. Set it in each user profile the probe can read.
    for (const profile of ['.zprofile', '.zshrc', '.bash_profile']) {
      writeFileSync(join(home, profile), 'export PATH=/probe/login:/usr/bin:/bin\n')
    }
    const moduleUrl = new URL('../../packages/server/src/cli-env.ts', import.meta.url).href
    const expected = ['/probe/login', '/usr/bin', '/bin', '/probe/app', join(home, '.local/bin')]
    for (const warm of [false, true]) {
      const script = `
        const { getCliPath, warmCliPath } = await import(${JSON.stringify(moduleUrl)})
        if (${warm}) await warmCliPath()
        process.stdout.write(getCliPath())
      `
      const result = Bun.spawnSync([node, '--input-type=module', '-e', script], {
        env: { PATH: '/usr/bin:/bin:/probe/app', HOME: home, ZDOTDIR: home },
      })
      expect(result.exitCode).toBe(0)
      const folders = result.stdout.toString().split(':')
      expect(folders.slice(0, expected.length)).toEqual(expected)
      expect(new Set(folders).size).toBe(folders.length)
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

// POSIX login-shell probe: Windows has no login shell to read.
test.skipIf(process.platform === 'win32')('the login shell PATH comes before the fallback install folders', async () => {
  // WHY: on a mise host the profile puts the tool folders ahead of ~/.local/bin,
  // which holds wrappers that run `mise x codex -- codex`. With ~/.local/bin
  // first, that `codex` was the wrapper again: the Codex app-server looped
  // forever and every Codex session stayed "connecting".
  const localBin = join(homedir(), '.local/bin')
  const launchPath = process.env.PATH
  process.env.PATH = '/usr/bin:/bin'
  try {
    const path = (await computeCliPathAsync([`echo /probe/mise/codex/bin:${localBin}`], 2_000)).split(':')
    expect(path).toContain('/probe/mise/codex/bin')
    expect(path.indexOf('/probe/mise/codex/bin')).toBeLessThan(path.indexOf(localBin))
  } finally {
    process.env.PATH = launchPath
  }
})

// POSIX login-shell probe: Windows has no login shell to read.
test.skipIf(process.platform === 'win32')('a probe that answers nothing falls through to the next one', async () => {
  const path = await computeCliPathAsync(['true', 'echo /second/bin'], 2_000)
  expect(path.split(':')).toContain('/second/bin')
})

function envProbeOutput(...entries: string[]): string {
  return ['profile banner\n', '__SOLUS_LOGIN_ENV_START__', ...entries, '__SOLUS_LOGIN_ENV_END__', ''].join('\0')
}

test('a Dock launch takes Solus and tool variables from the login shell, but no provider keys', () => {
  // WHY: launched from the Dock, the app has none of the user's profile, so an
  // exported SOLUS_DATA_DIR silently fell back to ~/.solus. Provider API keys
  // stay out: importing one would change which account an agent bills.
  const imported = loginShellEnvToImport(envProbeOutput(
    'SOLUS_DATA_DIR=/data/solus',
    'SSH_AUTH_SOCK=/tmp/agent.sock',
    'OTEL_EXPORTER_OTLP_ENDPOINT=http://collector:4318',
    'CODEX_HOME=/codex',
    'ANTHROPIC_API_KEY=secret',
    'OPENAI_API_KEY=secret',
    'HOME=/elsewhere',
  ), {})
  expect([...imported]).toEqual([
    ['SOLUS_DATA_DIR', '/data/solus'],
    ['SSH_AUTH_SOCK', '/tmp/agent.sock'],
    ['OTEL_EXPORTER_OTLP_ENDPOINT', 'http://collector:4318'],
    ['CODEX_HOME', '/codex'],
  ])
})

test('a variable the app was launched with wins over the login shell, even when empty', () => {
  const imported = loginShellEnvToImport(envProbeOutput('SOLUS_DATA_DIR=/profile', 'SOLUS_PORT=4000'), { SOLUS_DATA_DIR: '/launch', SOLUS_PORT: '' })
  expect(imported.size).toBe(0)
})

test('profile noise and multiline values do not corrupt the environment', () => {
  // WHY: interactive profiles print banners, and `SOLUS_X=a=b` or a value with
  // newlines must come through whole rather than split into fake variables.
  const output = 'SOLUS_FAKE=from-banner\n' + envProbeOutput('SOLUS_NOTE=line one\nSOLUS_INJECTED=no', 'SOLUS_PAIR=a=b')
  expect([...loginShellEnvToImport(output, {})]).toEqual([
    ['SOLUS_NOTE', 'line one\nSOLUS_INJECTED=no'],
    ['SOLUS_PAIR', 'a=b'],
  ])
  expect(loginShellEnvToImport('SOLUS_DATA_DIR=/x\n', {}).size).toBe(0)
})

// POSIX login-shell probe: Windows has no login shell to read.
test.skipIf(process.platform === 'win32')('importing the login shell environment sets only what is missing in process.env', async () => {
  const names = ['SOLUS_LOGIN_ENV_TEST_NEW', 'SOLUS_LOGIN_ENV_TEST_SET']
  process.env.SOLUS_LOGIN_ENV_TEST_SET = 'launch'
  try {
    const output = envProbeOutput('SOLUS_LOGIN_ENV_TEST_NEW=profile', 'SOLUS_LOGIN_ENV_TEST_SET=profile')
    const command = `printf '${output.replaceAll('\0', '\\0').replaceAll('\n', '\\n')}'`
    expect(await importLoginShellEnv(['true', command], 2_000)).toEqual(['SOLUS_LOGIN_ENV_TEST_NEW'])
    expect(process.env.SOLUS_LOGIN_ENV_TEST_NEW).toBe('profile')
    expect(process.env.SOLUS_LOGIN_ENV_TEST_SET).toBe('launch')
  } finally {
    for (const name of names) delete process.env[name]
  }
})

// POSIX login-shell probe: Windows has no login shell to read.
test.skipIf(process.platform === 'win32')('a shell that ignores SIGTERM does not hang the probe', async () => {
  // WHY: startup and every turn await this probe. A signal the shell ignores
  // left it waiting for a `close` that never came.
  const stuck = "trap '' TERM; while :; do sleep 1; done"
  const path = await computeCliPathAsync([stuck, 'echo /probe/bin'], 100)
  expect(path.split(':')).toContain('/probe/bin')
}, 3_000)

// POSIX login-shell probe: Windows has no login shell to read.
test.skipIf(process.platform === 'win32')('a process that keeps stdout open does not cost the answer the shell printed', async () => {
  // WHY: a profile can start a daemon that inherits stdout. The shell has exited
  // and said what we asked, but `close` waits for every holder of the pipe.
  const path = await computeCliPathAsync(['sleep 6 & echo /probe/bin'], 100)
  expect(path.split(':')).toContain('/probe/bin')
}, 3_000)
