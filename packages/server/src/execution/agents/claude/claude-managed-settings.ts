import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { cloudOrganizationId, hasManagedCompute } from '../../../host/machine-kind'
import { hostPolicies, hostPolicyStore } from '../../../host/policy/host-policy-store'
import { createLogger } from '../../../logger'

const log = createLogger('main', 'claude-managed-settings')

export const CLAUDE_ORGANIZATION_SETTINGS_FILE = '/etc/claude-code/managed-settings.d/50-solus-organization.json'

export interface ClaudeManagedSettingsTarget {
  file: string
  organizations: () => readonly string[] | null
}

export function claudeOrganizationSettings(organizations: readonly string[] | null): string | null {
  return organizations ? `${JSON.stringify({ allowedAdminConsoleOrgUUIDs: organizations }, null, 2)}\n` : null
}

export function applyClaudeManagedSettings(target: ClaudeManagedSettingsTarget): void {
  const organizations = target.organizations()
  const content = claudeOrganizationSettings(organizations)
  try {
    const current = readCurrent(target.file)
    if (current === content) return
    if (content === null) {
      rmSync(target.file, { force: true })
      log.info('claude_managed_settings_removed', { path: target.file })
      return
    }
    mkdirSync(dirname(target.file), { recursive: true })
    writeFileSync(target.file, content, { mode: 0o644 })
    log.info('claude_managed_settings_written', { path: target.file, organizations: organizations?.length ?? 0 })
  } catch (error) {
    log.warn('claude_managed_settings_failed', { path: target.file, error: error instanceof Error ? error.message : String(error) })
  }
}

export function startClaudeManagedSettings(): () => void {
  const organizationId = cloudOrganizationId()
  if (!organizationId || !hasManagedCompute() || process.platform !== 'linux') return () => {}
  const target: ClaudeManagedSettingsTarget = {
    file: CLAUDE_ORGANIZATION_SETTINGS_FILE,
    organizations: () => hostPolicies().forWork(organizationId).claudeAdminConsoleOrganizations(),
  }
  applyClaudeManagedSettings(target)
  return hostPolicyStore().onChanged(() => applyClaudeManagedSettings(target))
}

function readCurrent(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}
