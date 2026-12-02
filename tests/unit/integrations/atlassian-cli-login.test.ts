import { describe, expect, test } from 'bun:test'
import { startCliLogin, type LoginCode, type PtySession } from '@solus/server/integrations/atlassian-cli/cli-login'
import { readLoginScreen, screenText } from '@solus/server/integrations/atlassian-cli/login-screen'

/**
 * The host-driven sign-in of the Atlassian CLI (docs/plans/atlassian-cli-server.md
 * §6, §11, §14). The screens are what `twg login` 1.4.8 wrote in the tests on
 * macOS (a plain terminal under `script(1)`) and on Windows (a pseudo-console),
 * with other codes and names.
 */

const ESC = '\u001b'

/** macOS under `script(1)` with a plain terminal: line by line, and the prompt one character at a time. */
const MAC_CODE = [
  '\r\n  TWG Login (OAuth)\r\n  ─────────────────\r\n\r\n  🔐 OAuth Device Authentication\r\n  ─────────────────────────────\r\n\r\n',
  '  Visit: https://auth.atlassian.com/oauth/activate?user_code=A9F8-7E11\r\n  Code:  A9F8-7E11\r\n',
  '  ⚠️  Only approve this request if you initiated it from your terminal.\r\n  ⚠️  Never approve requests you did not initiate.\r\n',
].join('')
const MAC_PROMPT = `│\r\n◆\r\n${[...'Open in browser?'].map((character) => ` \r\n \r\n${character}\r\n│\r\n`).join('')}●\r\nY\r\n/\r\n○\r\nn\r\n└\r\n`
const MAC_WAITING = '  Skipped — copy the URL above to authenticate.\r\n●   Waiting for authentication in browser...\r\n●   Waiting for authentication in browser... (270s remaining)\r\n'
const MAC_DONE = '✓   Authentication successful!\r\n✓   Authenticated as Ada Lovelace (70121:abc-def)\r\n✓   Found 1 accessible sites\r\n  ✓ Auto-selected: acme (acme.atlassian.net)\r\nSaved profile acme-oauth (default).\r\n'

/** Windows under the pseudo-console: control sequences, a cursor move in place of a line break, the prompt in one piece. */
const WINDOWS_CODE = [
  `${ESC}[?9001h${ESC}[?1004h${ESC}[?25l${ESC}[2J${ESC}[m${ESC}[H${ESC}]0;C:\\Users\\ada\\AppData\\twg.exe\u0007${ESC}[?25h`,
  `\r\n  ${ESC}[1mTWG Login (OAuth)${ESC}[22m\r\n  ─────────────────${ESC}[9;1H`,
  `  Visit: ${ESC}[38;2;75;159;225mhttps://auth.atlassian.com/oauth/activate?user_code=05E2-B5C8\r\n`,
  `${ESC}[m  Code:  ${ESC}[38;2;75;159;225m05E2-B5C8${ESC}[m\r\n  ⚠️  Only approve this request if you initiated it from your terminal.\r\n|\r\n*  Open in browser?\r\n|  > Y /   n\r\n—${ESC}[?25l`,
].join('')
const WINDOWS_WAITING = `${ESC}[14;1Ho  Open in browser?${ESC}[K\r\n|  n${ESC}[K\r\n  Skipped — copy the URL above to authenticate.${ESC}[K\r\n-   Waiting for authentication in browser...${ESC}[K\r/   Waiting for authentication in browser... (300s remaining)${ESC}[K${ESC}[139C`

function fakeLogin(options: { expiryGraceMs?: number } = {}) {
  const keys: string[] = []
  const codes: LoginCode[] = []
  let approvals = 0
  let stops = 0
  let emit: (text: string) => void = () => undefined
  let end: (exitCode: number | null) => void = () => undefined
  const session: PtySession = {
    ended: new Promise((resolve) => { end = resolve }),
    write: (text) => { keys.push(text) },
    stop: () => {
      stops += 1
      end(null)
    },
  }
  const login = startCliLogin({
    start: (onOutput) => {
      emit = onOutput
      return session
    },
    onCode: (code) => codes.push(code),
    onApproved: () => { approvals += 1 },
    now: () => Date.parse('2026-12-01T10:00:00.000Z'),
    expiryGraceMs: options.expiryGraceMs,
  })
  return { login, keys, codes, emit: (text: string) => emit(text), end: (exitCode: number | null) => end(exitCode), approvals: () => approvals, stops: () => stops }
}

describe('the screen of the sign-in', () => {
  test('a pseudo-console screen reads as plain text', () => {
    const text = screenText(WINDOWS_CODE)
    expect(text).not.toContain(ESC)
    expect(text).not.toContain('twg.exe')
    expect(text).toContain('Visit: https://auth.atlassian.com/oauth/activate?user_code=05E2-B5C8\n')
  })

  test('the link and the code are found on both platforms', () => {
    expect(readLoginScreen(MAC_CODE)).toMatchObject({ verificationUrl: 'https://auth.atlassian.com/oauth/activate?user_code=A9F8-7E11', userCode: 'A9F8-7E11' })
    expect(readLoginScreen(WINDOWS_CODE)).toMatchObject({ verificationUrl: 'https://auth.atlassian.com/oauth/activate?user_code=05E2-B5C8', userCode: '05E2-B5C8', asksBrowser: true })
  })

  test('a prompt drawn one character at a time is still the prompt', () => {
    expect(readLoginScreen(MAC_CODE).asksBrowser).toBe(false)
    expect(readLoginScreen(MAC_CODE + MAC_PROMPT).asksBrowser).toBe(true)
  })

  test('the newest countdown is the time left', () => {
    expect(readLoginScreen(MAC_CODE + MAC_PROMPT + MAC_WAITING)).toMatchObject({ waiting: true, remainingSeconds: 270 })
    expect(readLoginScreen(WINDOWS_CODE + WINDOWS_WAITING).remainingSeconds).toBe(300)
  })

  test('a link that is not at Atlassian is not a sign-in link', () => {
    // WHY: the client opens this link in the person's browser. Only the screen says what it is, so the host checks where it goes.
    const elsewhere = MAC_CODE.replace('https://auth.atlassian.com/oauth/activate', 'https://auth.atlassian.com.evil.example/activate')
    expect(readLoginScreen(elsewhere).verificationUrl).toBeNull()
    expect(readLoginScreen(MAC_CODE.replace('https://', 'http://')).verificationUrl).toBeNull()
  })
})

describe('the host drives the sign-in', () => {
  test('on macOS: it answers no to the browser prompt, gives the code, and ends signed in', async () => {
    const { login, keys, codes, emit, end, approvals } = fakeLogin()
    emit(MAC_CODE)
    expect(keys).toEqual([])
    emit(MAC_PROMPT)
    // WHY: the prompt's default is yes. Enter would open a browser on the host, which can be another machine than the person's.
    expect(keys).toEqual(['n'])
    expect(codes).toEqual([{ userCode: 'A9F8-7E11', verificationUrl: 'https://auth.atlassian.com/oauth/activate?user_code=A9F8-7E11', expiresAt: '2026-12-01T10:05:00.000Z' }])
    emit(MAC_WAITING)
    emit(MAC_DONE)
    expect(approvals()).toBe(1)
    end(0)
    expect(await login.result).toEqual({ kind: 'signed-in', account: 'Ada Lovelace' })
    // One key for the whole sign-in, and the code given once.
    expect(keys).toEqual(['n'])
    expect(codes).toHaveLength(1)
  })

  test('on Windows: the same, from a screen with control sequences', async () => {
    const { login, keys, codes, emit, end } = fakeLogin()
    emit(WINDOWS_CODE)
    expect(keys).toEqual(['n'])
    expect(codes[0]).toMatchObject({ userCode: '05E2-B5C8', verificationUrl: 'https://auth.atlassian.com/oauth/activate?user_code=05E2-B5C8' })
    emit(WINDOWS_WAITING)
    emit(`\r\n${ESC}[32m✓${ESC}[m   Authentication successful!\r\n✓   Authenticated as Ada Lovelace (70121:abc-def)\r\n`)
    end(0)
    expect(await login.result).toEqual({ kind: 'signed-in', account: 'Ada Lovelace' })
  })

  test('an account with more than one site: it accepts the CLI\'s first entry, because Solus asks for the site itself', async () => {
    const { login, keys, emit, end } = fakeLogin()
    emit(MAC_CODE + MAC_PROMPT + MAC_WAITING)
    emit('✓   Authentication successful!\r\n✓   Authenticated as Ada Lovelace (70121:abc)\r\n✓   Found 3 accessible sites\r\n\r\n◆  Select your default site\r\n│  Type to filter sites...\r\n│  ● acme (acme.atlassian.net)\r\n│  ○ acme-support (acme-support.atlassian.net)\r\n')
    expect(keys).toEqual(['n', '\r'])
    emit('  ✓ Selected: acme (acme.atlassian.net)\r\nSaved profile acme-oauth (default).\r\n')
    end(0)
    expect((await login.result).kind).toBe('signed-in')
    expect(keys).toEqual(['n', '\r'])
  })

  test('Atlassian refused: the reason is the refusal', async () => {
    const { login, emit, end } = fakeLogin()
    emit(MAC_CODE + MAC_PROMPT + MAC_WAITING)
    emit('✗   Authentication failed: Authentication was denied by the user.\r\n')
    end(1)
    expect(await login.result).toMatchObject({ kind: 'failed', reason: 'refused' })
  })

  test('the CLI reports an expired code: the reason is the expiry', async () => {
    const { login, emit, end } = fakeLogin()
    emit(MAC_CODE + MAC_PROMPT + MAC_WAITING)
    emit('✗   Authentication failed: The device code has expired. Please try again.\r\n')
    end(1)
    expect(await login.result).toMatchObject({ kind: 'failed', reason: 'expired' })
  })

  test('a CLI that says nothing after the code\'s end is stopped by the host', async () => {
    // WHY: without this, a sign-in nobody approves keeps a process and a "waiting" step for ever.
    const { login, emit, stops } = fakeLogin({ expiryGraceMs: 20 })
    emit(MAC_CODE + MAC_PROMPT + MAC_WAITING.replace('(270s remaining)', '(0s remaining)') )
    expect(await login.result).toMatchObject({ kind: 'failed', reason: 'expired' })
    expect(stops()).toBe(1)
  })

  test('cancel stops the CLI, and the result is the cancel, not a failure of the CLI', async () => {
    const { login, emit, stops } = fakeLogin()
    emit(MAC_CODE + MAC_PROMPT)
    login.cancel()
    expect(await login.result).toMatchObject({ kind: 'failed', reason: 'cancelled' })
    expect(stops()).toBe(1)
  })

  test('a CLI that ends with no approval is a failure, though its exit code is 0', async () => {
    const { login, emit, end } = fakeLogin()
    emit(MAC_CODE)
    end(0)
    expect(await login.result).toMatchObject({ kind: 'failed', reason: 'cli' })
  })
})
