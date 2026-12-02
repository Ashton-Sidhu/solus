import type { AtlassianCliInstallStep, AtlassianCliSetup, AtlassianCliSignInStep, AtlassianCliSite, AtlassianCliSiteStep } from '@solus/contracts/atlassian-cli'
import type { Integration, IntegrationConnection } from '@solus/contracts/integration-types'

/**
 * The setup of the Atlassian CLI server in words and steps
 * (docs/plans/atlassian-cli-server.md §13): what the connect dialog, the
 * server's row, and the connect card show for one setup record.
 */

/** How the one Atlassian entry connects (§2). */
export type AtlassianConnectionMethod = 'rovo' | 'cli'

export const ATLASSIAN_CLI_NAME = 'Atlassian'
/** Not the slug of the Rovo record, which the host makes from the catalog's name. */
export const ATLASSIAN_CLI_SLUG = 'atlassian-cli'
export const ATLASSIAN_API_TOKENS_URL = 'https://id.atlassian.com/manage-profile/security/api-tokens'
/** The address whose logo the server's row shows: the server's own address, `solus:atlassian-cli`, has none. */
export const ATLASSIAN_LOGO_ADDRESS = 'https://atlassian.com'

/** The address is the Atlassian Rovo MCP server's, as the catalog lists it (`https://mcp.atlassian.com/v1/mcp`). */
export function isAtlassianRovoAddress(url: string): boolean {
  return URL.canParse(url) && new URL(url).hostname === 'mcp.atlassian.com'
}

/** The server runs a vendor's CLI: its connection is a setup in steps, not a sign-in. */
export function isCliIntegration(integration: Pick<Integration, 'auth'> | null | undefined): boolean {
  return integration?.auth.kind === 'cli'
}

/**
 * The setup as the person's connection qualifies it: a sign-in that the CLI
 * refused later reads as refused, not as done. The host does this for the
 * answer of a request; an event carries the record without it.
 */
export function qualifiedCliSetup(setup: AtlassianCliSetup, connection: Pick<IntegrationConnection, 'status'> | null): AtlassianCliSetup {
  if (connection?.status !== 'needs-sign-in' || setup.signIn.state !== 'done') return setup
  return { ...setup, signIn: { state: 'failed', reason: 'refused', message: 'Atlassian did not accept the saved sign-in. Sign in again.' } }
}

export type CliSetupStepKey = 'install' | 'sign-in' | 'site'

export function isCliSetupStepKey(key: string): key is CliSetupStepKey {
  return key === 'install' || key === 'sign-in' || key === 'site'
}

/** One step of the setup, as `StepRail` draws it. `warning`: one action recovers it. `failed`: the step failed. */
export interface CliSetupStep {
  key: CliSetupStepKey
  title: string
  hint: string
  state: 'done' | 'current' | 'next' | 'warning' | 'failed'
}

function megabytes(bytes: number): number {
  return Math.round(bytes / 1024 / 1024)
}

/** "42 of 107 MB", or "42 MB" when the server sent no length. */
export function downloadText(receivedBytes: number, totalBytes: number | null): string {
  return totalBytes ? `${megabytes(receivedBytes)} of ${megabytes(totalBytes)} MB` : `${megabytes(receivedBytes)} MB`
}

/** The part of the download that arrived, 0 to 100, or null when the total is not known: no bar then. */
export function downloadPercent(receivedBytes: number, totalBytes: number | null): number | null {
  if (!totalBytes || totalBytes <= 0) return null
  return Math.min(100, Math.max(0, Math.round((receivedBytes / totalBytes) * 100)))
}

/** The whole seconds until `expiresAt`, never below zero. A time that does not parse gives zero. */
export function secondsLeft(expiresAt: string, now: number): number {
  const left = Math.ceil((Date.parse(expiresAt) - now) / 1000)
  return Number.isFinite(left) ? Math.max(0, left) : 0
}

/** "4:12" for the countdown of the code. */
export function timeLeftText(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** The site's host, such as `acme.atlassian.net`. */
export function siteHost(site: Pick<AtlassianCliSite, 'url'>): string {
  return URL.canParse(site.url) ? new URL(site.url).host : site.url
}

export function signInMethodText(method: 'oauth' | 'apiToken'): string {
  return method === 'oauth' ? 'OAuth' : 'API token'
}

function installStep(install: AtlassianCliInstallStep, hostLabel: string | undefined): CliSetupStep {
  if (install.state === 'done') return { key: 'install', title: `CLI ${install.version} installed`, hint: hostLabel ? `On ${hostLabel}.` : 'On this host.', state: 'done' }
  if (install.state === 'failed') return { key: 'install', title: 'Install', hint: '', state: 'failed' }
  return { key: 'install', title: 'Install', hint: 'Solus downloads Atlassian’s CLI to this host.', state: 'current' }
}

function signInStep(signIn: AtlassianCliSignInStep, isOpen: boolean, usesApiToken: boolean): CliSetupStep {
  if (!isOpen) return { key: 'sign-in', title: 'Sign in', hint: 'With a code at Atlassian.', state: 'next' }
  if (signIn.state === 'done') {
    return { key: 'sign-in', title: `Connected as ${signIn.account}`, hint: `Signed in with ${signIn.method === 'oauth' ? 'OAuth' : 'an API token'}.`, state: 'done' }
  }
  if (usesApiToken) return { key: 'sign-in', title: 'Sign in with an API token', hint: '', state: 'current' }
  if (signIn.state === 'failed' && signIn.reason === 'expired') return { key: 'sign-in', title: 'Sign in', hint: '', state: 'warning' }
  // A sign-in that the person cancelled is not a failure: the step waits for them.
  if (signIn.state === 'failed' && signIn.reason !== 'cancelled') return { key: 'sign-in', title: 'Sign in', hint: '', state: 'failed' }
  return { key: 'sign-in', title: 'Sign in', hint: '', state: 'current' }
}

function siteStep(site: AtlassianCliSiteStep, isOpen: boolean): CliSetupStep {
  if (!isOpen) return { key: 'site', title: 'Choose site', hint: 'Only when your account has more than one.', state: 'next' }
  if (site.state === 'done') return { key: 'site', title: siteHost(site.site), hint: site.site.name, state: 'done' }
  if (site.state === 'failed') return { key: 'site', title: 'Choose site', hint: '', state: 'failed' }
  return { key: 'site', title: 'Choose site', hint: site.state === 'choosing' ? 'Agents use this site unless they name another.' : '', state: 'current' }
}

/**
 * The three steps of a setup: Install, Sign in, and Choose site. A step is
 * open only when the one before it is done; a done step folds to one line.
 * Before the first read, each step waits.
 */
export function cliSetupSteps(setup: AtlassianCliSetup | null, options: { hostLabel?: string; usesApiToken?: boolean } = {}): CliSetupStep[] {
  if (!setup) {
    return [
      { key: 'install', title: 'Install', hint: 'Solus downloads Atlassian’s CLI to this host.', state: 'current' },
      signInStep({ state: 'waiting' }, false, false),
      siteStep({ state: 'waiting' }, false),
    ]
  }
  const isInstalled = setup.install.state === 'done'
  return [
    installStep(setup.install, options.hostLabel),
    signInStep(setup.signIn, isInstalled, !!options.usesApiToken),
    siteStep(setup.site, isInstalled && setup.signIn.state === 'done'),
  ]
}

/** The step that the person is at: the first one that is not done. Null when the setup is complete. */
export function openCliStep(steps: readonly CliSetupStep[]): CliSetupStepKey | null {
  return steps.find((step) => step.state !== 'done')?.key ?? null
}

/** What the steps show now, as one text: when it changes, the controls on screen changed. */
export function cliSetupViewKey(setup: AtlassianCliSetup | null, usesApiToken: boolean): string {
  return setup ? `${setup.install.state}/${setup.signIn.state}/${setup.site.state}/${usesApiToken}` : `none/${usesApiToken}`
}

/** Why the email of the API token form cannot be an Atlassian account, or null when it can. */
export function apiTokenEmailProblem(email: string): string | null {
  return /^\S+@\S+\.\S+$/.test(email.trim()) ? null : 'Enter the email of your Atlassian account.'
}

/** Nothing of the setup runs and nothing needs the person: a connect card shows one line with Connect. */
export function cliSetupIsIdle(setup: AtlassianCliSetup | null): boolean {
  if (!setup) return true
  return (setup.install.state === 'waiting' || setup.install.state === 'done') && setup.signIn.state === 'waiting' && setup.site.state === 'waiting'
}

/** The setup in a few words for the server's row while it is not connected, or null when the connection's own words say it. */
export function cliSetupStatusText(setup: AtlassianCliSetup | null): { text: string; tone: 'attention' | 'error' | 'muted' } | null {
  if (!setup) return null
  if (setup.install.state === 'downloading' || setup.install.state === 'checking') return { text: 'Installing', tone: 'muted' }
  if (setup.install.state === 'failed') return { text: 'Install failed', tone: 'error' }
  if (setup.install.state !== 'done') return null
  if (setup.signIn.state === 'code') return { text: 'Waiting for your approval', tone: 'attention' }
  if (setup.signIn.state === 'starting' || setup.signIn.state === 'finishing') return { text: 'Signing in', tone: 'muted' }
  if (setup.signIn.state !== 'done') return null
  if (setup.site.state === 'choosing') return { text: 'Choose a site', tone: 'attention' }
  if (setup.site.state === 'failed') return { text: 'Could not read the sites', tone: 'error' }
  return null
}
