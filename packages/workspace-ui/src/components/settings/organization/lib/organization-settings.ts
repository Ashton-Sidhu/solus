import type { PolicyApiResult } from '@solus/contracts/host-api'
import type { InsightsVisibility, OrganizationHostRules, OrganizationSettingsResponse } from '@solus/contracts/policy-api'

export function canManageOrganization(settings: Pick<OrganizationSettingsResponse, 'role'>): boolean {
  return settings.role === 'owner'
}

export function packagesFromText(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).filter(Boolean))]
}

export function changedHostRules(rules: OrganizationHostRules, change: Partial<OrganizationHostRules>): OrganizationHostRules {
  const next = { ...rules, ...change }
  return next.defaultSetupScript?.trim() ? next : { ...next, defaultSetupScript: null }
}

export function sameHostRules(rules: OrganizationHostRules, next: OrganizationHostRules): boolean {
  return rules.allowCloudHosts === next.allowCloudHosts &&
    rules.allowPersonalHosts === next.allowPersonalHosts &&
    rules.defaultSetupScript === next.defaultSetupScript &&
    rules.defaultPackages.join(' ') === next.defaultPackages.join(' ')
}

export function organizationSettingsMessage(result: PolicyApiResult<unknown>): string | null {
  switch (result.kind) {
    case 'ok': return null
    case 'conflict': return 'Another owner saved first. Their settings are shown. Make your change again.'
    case 'rejected': return `Not saved: ${result.issues.join('; ')}.`
    case 'forbidden': return 'Only an owner of this organization can change its settings.'
    case 'signed-out': return 'Sign in to Solus again to change these settings.'
    case 'offline': return 'Solus could not reach your account. Nothing was saved.'
    case 'error': return result.message ?? `Solus Cloud did not accept the change (${result.code}).`
  }
}

export type OrganizationConsolePage = 'members' | 'invite' | 'audit' | 'leave' | 'delete'

export function organizationConsoleUrl(consoleUrl: string, organizationId: string, page: OrganizationConsolePage): string {
  return new URL(`/organizations/${encodeURIComponent(organizationId)}/${page}`, consoleUrl).toString()
}

export const INSIGHTS_VISIBILITY_CHOICES = [
  { value: 'own', label: 'Members see their own turns' },
  { value: 'teams', label: "Members also see their teams' turns" },
] as const satisfies ReadonlyArray<{ value: InsightsVisibility; label: string }>
