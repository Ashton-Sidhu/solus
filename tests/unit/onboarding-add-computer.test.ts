import { describe, expect, test } from 'bun:test'
import { linkCodeLinkOf, parseLinkCodeLink } from '@solus/contracts/link-code-link'
import { desktopDownloadUrl } from '@solus/contracts/remote-machines'
import { readLinkCodeState, reportLinkCodeOpened } from '@solus/client-core/link-code-state'
import { desktopInstallTimeline } from '@solus/workspace-ui/components/onboarding/lib/add-computer'
import { defaultInstallShell, linkCommandFor, serverInstallCommand } from '@solus/workspace-ui/components/onboarding/lib/host-link-command'

// Add a computer and the desktop link page (docs/plans/one-page-onboarding.md decisions 11 and 12, §3.4).

const TICKET = 'set_ABCDEFGHJKMNPQRS'

describe('the solus://link that opens the desktop app on its link page', () => {
  test('a link made from a code reads back to the same ticket and account plane', () => {
    const link = linkCodeLinkOf(`${TICKET}@app.solus.sh`)
    expect(parseLinkCodeLink(link)).toEqual({ ticket: TICKET, directoryUrl: 'https://app.solus.sh' })
  })

  test('a code must name its account plane: a bare ticket would link to a default the page did not mean', () => {
    expect(parseLinkCodeLink(linkCodeLinkOf(TICKET))).toBeNull()
  })

  test('an organization code never links the desktop app, which is a personal computer always', () => {
    expect(parseLinkCodeLink(linkCodeLinkOf('org_ABCDEFGHJKMNPQRS@app.solus.sh'))).toBeNull()
  })

  test('any other link, or a ticket with a quote or a space, is refused', () => {
    for (const value of ['solus://app-shortcut/h/a', `solus://link?code=${TICKET}@app.solus.sh&x=1`, "solus://link?code=set_a'b@app.solus.sh", 'solus://link?code=set_a%20b@app.solus.sh']) {
      expect(parseLinkCodeLink(value)).toBeNull()
    }
  })
})

describe('the desktop app timeline', () => {
  const statuses = (input: Parameters<typeof desktopInstallTimeline>[0]) => desktopInstallTimeline(input).map((entry) => entry.status)

  test('the page sees only the download click and the code, so each fact ends its own steps', () => {
    expect(statuses({ hasDownloaded: false, codeState: 'waiting' })).toEqual(['open', 'next', 'next', 'next'])
    expect(statuses({ hasDownloaded: true, codeState: 'waiting' })).toEqual(['done', 'open', 'next', 'next'])
    // WHY: an app opened the code, so it is installed and open, even if the download was not from this page.
    expect(statuses({ hasDownloaded: false, codeState: 'opened' })).toEqual(['done', 'done', 'done', 'open'])
    expect(statuses({ hasDownloaded: true, codeState: 'used' })).toEqual(['done', 'done', 'done', 'done'])
  })

  test('in pair mode there are three steps, and pairing is not stuck dimmed after download', () => {
    expect(statuses({ hasDownloaded: false, codeState: null, mode: 'pair' })).toEqual(['open', 'next', 'next'])
    expect(statuses({ hasDownloaded: true, codeState: null, mode: 'pair' })).toEqual(['done', 'open', 'open'])
  })

  test('no step spins: a step that waits on the person is open with its number', () => {
    expect(desktopInstallTimeline({ hasDownloaded: true, codeState: 'waiting' }).every((entry) => entry.marker !== 'spinner')).toBe(true)
  })

  test('the download is the site’s build for each system', () => {
    expect(desktopDownloadUrl('macos')).toBe('https://solus.sh/api/download')
    expect(desktopDownloadUrl('windows')).toBe('https://solus.sh/api/download?platform=windows')
  })
})

describe('the server command', () => {
  const code = { ticket: TICKET, expiresAt: 0, directoryUrl: 'https://app.solus.sh' }

  test('a browser on Windows opens on the PowerShell tab, and each tab has its own command', () => {
    // WHY: the Unix command fails in PowerShell, which left a Windows person with a code that never linked.
    expect(defaultInstallShell('windows')).toBe('windows')
    expect(defaultInstallShell('macos')).toBe('unix')
    expect(linkCommandFor('windows', code)).toContain(`-Link '${TICKET}@app.solus.sh'`)
    expect(linkCommandFor('unix', code)).toContain(`--link ${TICKET}@app.solus.sh`)
  })

  test('with no account, the command only installs and starts Solus; the person pairs after', () => {
    expect(serverInstallCommand('unix')).toEndWith('| sh -s -- --setup')
    expect(serverInstallCommand('windows')).toEndWith('-Setup')
  })
})

describe('the state of a link code, asked with the code alone', () => {
  const code = { ticket: TICKET, directoryUrl: 'https://app.solus.sh' }

  test('the app reports the code opened with the machine name, and reads the account back', async () => {
    const calls: Array<{ url: string; body: string }> = []
    const fetchImpl = (async (url: URL | string, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body) })
      return Response.json({ state: 'opened', machineName: 'DESKTOP-7K2M', account: { email: 'avery@acme.dev' } })
    }) as typeof fetch
    const state = await reportLinkCodeOpened(code, 'DESKTOP-7K2M', fetchImpl)
    expect(calls[0]).toEqual({ url: 'https://app.solus.sh/v1/enrollment-tickets/opened', body: JSON.stringify({ ticket: TICKET, machineName: 'DESKTOP-7K2M' }) })
    expect(state?.account?.email).toBe('avery@acme.dev')
  })

  test('a refused code or an answer of another shape is no state, never a guess', async () => {
    const refused = (async () => new Response('', { status: 401 })) as unknown as typeof fetch
    const odd = (async () => Response.json({ state: 'gone' })) as unknown as typeof fetch
    expect(await readLinkCodeState(code, refused)).toBeNull()
    expect(await readLinkCodeState(code, odd)).toBeNull()
  })
})
