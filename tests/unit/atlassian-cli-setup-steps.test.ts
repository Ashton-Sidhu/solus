import { describe, expect, test } from 'bun:test'
import type { AtlassianCliSetup, AtlassianCliSite } from '@solus/contracts/atlassian-cli'
import {
  apiTokenEmailProblem, cliSetupIsIdle, cliSetupStatusText, cliSetupSteps, downloadPercent, downloadText, isAtlassianRovoAddress,
  openCliStep, qualifiedCliSetup, secondsLeft, siteHost, timeLeftText,
} from '@solus/workspace-ui/components/settings/atlassian-cli/lib/cli-setup-steps'
import { connectTimeline } from '@solus/workspace-ui/components/settings/lib/connect-timeline'

// docs/plans/atlassian-cli-server.md §13: the setup record of the host, as the
// connect dialog, the server's row, and the connect card show it. One record
// gives one step that is open; a done step folds to one line.

const ACME: AtlassianCliSite = { name: 'Acme', url: 'https://acme.atlassian.net', cloudId: 'cloud-acme' }
const SUPPORT: AtlassianCliSite = { name: 'Acme Support', url: 'https://acme-support.atlassian.net', cloudId: 'cloud-support' }
const MB = 1024 * 1024

function setup(change: Partial<AtlassianCliSetup> = {}): AtlassianCliSetup {
  return { install: { state: 'waiting' }, signIn: { state: 'waiting' }, site: { state: 'waiting' }, rovoCommands: false, revision: 1, ...change }
}
const installed = { state: 'done', version: '1.4.8' } as const
const signedIn = { state: 'done', method: 'oauth', account: 'ada@acme.com' } as const
const states = (record: AtlassianCliSetup | null, usesApiToken = false) => cliSetupSteps(record, { hostLabel: 'MacBook Pro', usesApiToken }).map((step) => step.state)

describe('the steps of a setup', () => {
  test('one step is open at a time, and the steps after it wait', () => {
    expect(states(null)).toEqual(['current', 'next', 'next'])
    expect(states(setup({ install: { state: 'downloading', receivedBytes: 1, totalBytes: 2 } }))).toEqual(['current', 'next', 'next'])
    expect(states(setup({ install: installed }))).toEqual(['done', 'current', 'next'])
    expect(states(setup({ install: installed, signIn: signedIn, site: { state: 'choosing', sites: [ACME, SUPPORT] } }))).toEqual(['done', 'done', 'current'])
    expect(states(setup({ install: installed, signIn: signedIn, site: { state: 'done', site: ACME, sites: [ACME] } }))).toEqual(['done', 'done', 'done'])
  })

  test('a sign-in from before the install does not open its step', () => {
    // The person signed in on this host, then the binary was removed: the install comes first again.
    expect(states(setup({ signIn: signedIn, site: { state: 'done', site: ACME, sites: [ACME] } }))).toEqual(['current', 'next', 'next'])
  })

  test('a done step folds to one line that says what it has', () => {
    const steps = cliSetupSteps(setup({ install: installed, signIn: { state: 'done', method: 'apiToken', account: 'ada@acme.com' }, site: { state: 'done', site: ACME, sites: [ACME] } }), { hostLabel: 'MacBook Pro' })
    expect(steps.map((step) => step.title)).toEqual(['CLI 1.4.8 installed', 'Connected as ada@acme.com', 'acme.atlassian.net'])
    expect(steps.map((step) => step.hint)).toEqual(['On MacBook Pro.', 'Signed in with an API token.', 'Acme'])
    expect(openCliStep(steps)).toBeNull()
  })

  test('an expired code is a warning, a refusal is a failure, and a cancel by the person is neither', () => {
    const signIn = (reason: 'expired' | 'refused' | 'cancelled' | 'cli') => states(setup({ install: installed, signIn: { state: 'failed', reason, message: 'x' } }))[1]
    expect(signIn('expired')).toBe('warning')
    expect(signIn('refused')).toBe('failed')
    expect(signIn('cli')).toBe('failed')
    expect(signIn('cancelled')).toBe('current')
  })

  test('a failed install and a failed site list are failures of their steps', () => {
    expect(states(setup({ install: { state: 'failed', reason: 'checksum', message: 'x' } }))).toEqual(['failed', 'next', 'next'])
    expect(states(setup({ install: installed, signIn: signedIn, site: { state: 'failed', message: 'x' } }))).toEqual(['done', 'done', 'failed'])
  })

  test('the API token form names its step, and keeps it open after an expired code', () => {
    const record = setup({ install: installed, signIn: { state: 'failed', reason: 'expired', message: 'x' } })
    const [, signIn] = cliSetupSteps(record, { hostLabel: 'MacBook Pro', usesApiToken: true })
    expect(signIn).toMatchObject({ title: 'Sign in with an API token', state: 'current' })
  })

  test('the step the person is at is the first one that is not done', () => {
    expect(openCliStep(cliSetupSteps(setup({ install: installed }), {}))).toBe('sign-in')
    expect(openCliStep(cliSetupSteps(setup({ install: installed, signIn: signedIn, site: { state: 'loading' } }), {}))).toBe('site')
  })
})

describe('the connect dialog with the Atlassian CLI', () => {
  const base = { isCommand: false, isStarting: false, server: { name: 'Atlassian · Atlassian CLI', where: 'Runs on MacBook Pro' }, signedInText: 'Ready' }

  test('the Atlassian entry starts with how to connect, before a server is named', () => {
    const timeline = connectTimeline({ ...base, step: 'method' })
    expect(timeline.map((step) => [step.key, step.title, step.state])).toEqual([
      ['server', 'How to connect', 'current'], ['sign-in', 'Sign in', 'next'], ['tools', 'Choose tools', 'next'],
    ])
  })

  test('Install, Sign in, and Choose site take the place of the one sign-in step', () => {
    const cliSteps = cliSetupSteps(setup({ install: installed }), { hostLabel: 'MacBook Pro' })
    const timeline = connectTimeline({ ...base, step: 'cli', cliSteps })
    expect(timeline.map((step) => step.key)).toEqual(['server', 'install', 'sign-in', 'site', 'tools'])
    expect(timeline.map((step) => step.state)).toEqual(['done', 'done', 'current', 'next', 'next'])
    expect(timeline[0]).toMatchObject({ title: 'Atlassian · Atlassian CLI', hint: 'Runs on MacBook Pro' })
  })

  test('with a site, the tools step opens and the setup stays as done lines', () => {
    const cliSteps = cliSetupSteps(setup({ install: installed, signIn: signedIn, site: { state: 'done', site: ACME, sites: [ACME] } }), { hostLabel: 'MacBook Pro' })
    expect(connectTimeline({ ...base, step: 'tools', cliSteps }).map((step) => step.state)).toEqual(['done', 'done', 'done', 'done', 'current'])
  })
})

describe('progress and time', () => {
  test('the download says how much arrived, and has a bar only when the total is known', () => {
    expect(downloadText(42 * MB, 107 * MB)).toBe('42 of 107 MB')
    expect(downloadPercent(42 * MB, 107 * MB)).toBe(39)
    expect(downloadText(42 * MB, null)).toBe('42 MB')
    expect(downloadPercent(42 * MB, null)).toBeNull()
    expect(downloadPercent(1, 0)).toBeNull()
    // More bytes than the server said do not push the bar past its end.
    expect(downloadPercent(120 * MB, 107 * MB)).toBe(100)
  })

  test('the time left counts whole seconds and stops at zero', () => {
    const now = Date.parse('2026-12-01T10:00:00Z')
    expect(secondsLeft('2026-12-01T10:04:12Z', now)).toBe(252)
    expect(secondsLeft('2026-12-01T10:00:00.400Z', now)).toBe(1)
    expect(secondsLeft('2026-12-01T09:59:00Z', now)).toBe(0)
    expect(secondsLeft('not a time', now)).toBe(0)
    expect(timeLeftText(252)).toBe('4:12')
    expect(timeLeftText(9)).toBe('0:09')
    expect(timeLeftText(-3)).toBe('0:00')
  })
})

describe('the setup outside the dialog', () => {
  test('the server\'s row says where a setup in progress stands', () => {
    expect(cliSetupStatusText(setup())).toBeNull()
    expect(cliSetupStatusText(setup({ install: { state: 'downloading', receivedBytes: 1, totalBytes: null } }))).toEqual({ text: 'Installing', tone: 'muted' })
    expect(cliSetupStatusText(setup({ install: { state: 'failed', reason: 'network', message: 'x' } }))?.tone).toBe('error')
    expect(cliSetupStatusText(setup({ install: installed, signIn: { state: 'code', userCode: '7KQ2-M4XD', verificationUrl: 'https://id.atlassian.com/x', expiresAt: '' } }))?.text).toBe('Waiting for your approval')
    expect(cliSetupStatusText(setup({ install: installed, signIn: signedIn, site: { state: 'choosing', sites: [ACME, SUPPORT] } }))?.text).toBe('Choose a site')
    // A complete setup is the connection's to describe.
    expect(cliSetupStatusText(setup({ install: installed, signIn: signedIn, site: { state: 'done', site: ACME, sites: [ACME] } }))).toBeNull()
  })

  test('a connect card stays one line only while nothing runs and nothing needs the person', () => {
    expect(cliSetupIsIdle(null)).toBe(true)
    expect(cliSetupIsIdle(setup())).toBe(true)
    expect(cliSetupIsIdle(setup({ install: installed }))).toBe(true)
    expect(cliSetupIsIdle(setup({ install: { state: 'downloading', receivedBytes: 0, totalBytes: null } }))).toBe(false)
    expect(cliSetupIsIdle(setup({ install: installed, signIn: { state: 'failed', reason: 'expired', message: 'x' } }))).toBe(false)
    expect(cliSetupIsIdle(setup({ install: installed, signIn: signedIn, site: { state: 'choosing', sites: [ACME, SUPPORT] } }))).toBe(false)
  })

  test('a sign-in that the CLI refused later reads as refused, not as done', () => {
    const record = setup({ install: installed, signIn: signedIn, site: { state: 'done', site: ACME, sites: [ACME] } })
    expect(qualifiedCliSetup(record, { status: 'connected' })).toBe(record)
    expect(qualifiedCliSetup(record, null)).toBe(record)
    expect(qualifiedCliSetup(record, { status: 'needs-sign-in' }).signIn).toMatchObject({ state: 'failed', reason: 'refused' })
    expect(states(qualifiedCliSetup(record, { status: 'needs-sign-in' }))).toEqual(['done', 'failed', 'next'])
  })

  test('only the Rovo MCP server\'s address makes the catalog entry ask how to connect', () => {
    expect(isAtlassianRovoAddress('https://mcp.atlassian.com/v1/mcp')).toBe(true)
    expect(isAtlassianRovoAddress('https://mcp.atlassian.com/v1/sse')).toBe(true)
    expect(isAtlassianRovoAddress('https://atlassian.com/mcp')).toBe(false)
    expect(isAtlassianRovoAddress('https://mcp.atlassian.com.example.org/v1/mcp')).toBe(false)
    expect(isAtlassianRovoAddress('solus:atlassian-cli')).toBe(false)
  })

  test('a site shows as its host, and the token form checks the email before the host does', () => {
    expect(siteHost(ACME)).toBe('acme.atlassian.net')
    expect(siteHost({ url: 'acme.atlassian.net' })).toBe('acme.atlassian.net')
    expect(apiTokenEmailProblem(' ada@acme.com ')).toBeNull()
    expect(apiTokenEmailProblem('ada')).not.toBeNull()
  })
})
