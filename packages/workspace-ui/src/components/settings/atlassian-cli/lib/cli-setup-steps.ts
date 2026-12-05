import type { AtlassianCliInstallStep, AtlassianCliSetup, AtlassianCliSignInStep, AtlassianCliSite, AtlassianCliSiteStep } from '@solus/contracts/atlassian-cli'
import type { Integration, IntegrationConnection } from '@solus/contracts/integration-types'


export type AtlassianConnectionMethod = 'rovo' | 'cli'

export const ATLASSIAN_CLI_NAME = 'Atlassian'
export const ATLASSIAN_CLI_SLUG = 'atlassian-cli'
export const ATLASSIAN_API_TOKENS_URL = 'https://id.atlassian.com/manage-profile/security/api-tokens'
export const ATLASSIAN_LOGO_ADDRESS = 'https://atlassian.com'

export function isAtlassianRovoAddress(url: string): boolean {
  return URL.canParse(url) && new URL(url).hostname === 'mcp.atlassian.com'
}

export function isCliIntegration(integration: Pick<Integration, 'auth'> | null | undefined): boolean {
  return integration?.auth.kind === 'cli'
}

export function qualifiedCliSetup(setup: AtlassianCliSetup, connection: Pick<IntegrationConnection, 'status'> | null): AtlassianCliSetup {
  if (connection?.status !== 'needs-sign-in' || setup.signIn.state !== 'done') return setup
  return { ...setup, signIn: { state: 'failed', reason: 'refused', message: 'Atlassian did not accept the saved sign-in. Sign in again.' } }
}

export type CliSetupStepKey = 'install' | 'sign-in' | 'site'

export function isCliSetupStepKey(key: string): key is CliSetupStepKey {
  return key === 'install' || key === 'sign-in' || key === 'site'
}

export interface CliSetupStep {
  key: CliSetupStepKey
  title: string
  hint: string
  state: 'done' | 'current' | 'next' | 'warning' | 'failed'
}

function megabytes(bytes: number): number {
  return Math.round(bytes / 1024 / 1024)
}

export function downloadText(receivedBytes: number, totalBytes: number | null): string {
  return totalBytes ? `${megabytes(receivedBytes)} of ${megabytes(totalBytes)} MB` : `${megabytes(receivedBytes)} MB`
}

export function downloadPercent(receivedBytes: number, totalBytes: number | null): number | null {
  if (!totalBytes || totalBytes <= 0) return null
  return Math.min(100, Math.max(0, Math.round((receivedBytes / totalBytes) * 100)))
}

export function secondsLeft(expiresAt: string, now: number): number {
  const left = Math.ceil((Date.parse(expiresAt) - now) / 1000)
  return Number.isFinite(left) ? Math.max(0, left) : 0
}

export function timeLeftText(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export function siteHost(site: Pick<AtlassianCliSite, 'url'>): string {
  return URL.canParse(site.url) ? new URL(site.url).host : site.url
}

function installStep(install: AtlassianCliInstallStep, hostLabel: string | undefined): CliSetupStep {
  if (install.state === 'done') return { key: 'install', title: `CLI ${install.version} installed`, hint: hostLabel ? `On ${hostLabel}` : '', state: 'done' }
  if (install.state === 'failed') return { key: 'install', title: 'Install', hint: '', state: 'failed' }
  return { key: 'install', title: 'Install', hint: '', state: 'current' }
}

function signInStep(signIn: AtlassianCliSignInStep, isOpen: boolean, usesApiToken: boolean): CliSetupStep {
  if (!isOpen) return { key: 'sign-in', title: 'Sign in', hint: 'In your browser.', state: 'next' }
  if (signIn.state === 'done') {
    return { key: 'sign-in', title: `Connected as ${signIn.account}`, hint: signIn.method === 'oauth' ? '' : 'With an API token', state: 'done' }
  }
  if (usesApiToken) return { key: 'sign-in', title: 'Sign in with an API token', hint: '', state: 'current' }
  if (signIn.state === 'failed' && signIn.reason === 'expired') return { key: 'sign-in', title: 'Sign in', hint: '', state: 'warning' }
  if (signIn.state === 'failed' && signIn.reason !== 'cancelled') return { key: 'sign-in', title: 'Sign in', hint: '', state: 'failed' }
  return { key: 'sign-in', title: 'Sign in', hint: '', state: 'current' }
}

function siteStep(site: AtlassianCliSiteStep, isOpen: boolean): CliSetupStep {
  if (!isOpen) return { key: 'site', title: 'Choose site', hint: 'The site agents use.', state: 'next' }
  if (site.state === 'done') return { key: 'site', title: siteHost(site.site), hint: site.site.name, state: 'done' }
  if (site.state === 'failed') return { key: 'site', title: 'Choose site', hint: '', state: 'failed' }
  return { key: 'site', title: 'Choose site', hint: site.state === 'choosing' ? 'The site agents use.' : '', state: 'current' }
}

export function cliSetupSteps(setup: AtlassianCliSetup | null, options: { hostLabel?: string; usesApiToken?: boolean } = {}): CliSetupStep[] {
  if (!setup) {
    return [
      { key: 'install', title: 'Install', hint: '', state: 'current' },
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

export function openCliStep(steps: readonly CliSetupStep[]): CliSetupStepKey | null {
  return steps.find((step) => step.state !== 'done')?.key ?? null
}

export function cliSetupViewKey(setup: AtlassianCliSetup | null, usesApiToken: boolean): string {
  return setup ? `${setup.install.state}/${setup.signIn.state}/${setup.site.state}/${usesApiToken}` : `none/${usesApiToken}`
}

export function apiTokenEmailProblem(email: string): string | null {
  return /^\S+@\S+\.\S+$/.test(email.trim()) ? null : 'Enter the email of your Atlassian account.'
}

export function cliSetupIsIdle(setup: AtlassianCliSetup | null): boolean {
  if (!setup) return true
  return (setup.install.state === 'waiting' || setup.install.state === 'done') && setup.signIn.state === 'waiting' && setup.site.state === 'waiting'
}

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
