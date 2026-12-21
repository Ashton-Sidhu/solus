import { z } from 'zod'
import packageJson from '../../../package.json'
import { isOlderVersion } from '@solus/contracts/version'
import { forwardCompatibleArray } from './forward-compat'
import { HOST_BOOLEAN_CAPABILITY_KEYS, type HostBooleanCapability } from './host-capabilities'
import type { HostCapabilities } from '@solus/contracts/types'

export const CLIENT_VERSION: string = packageJson.version

export interface VersionSkewNotice {
  direction: 'host-older' | 'host-newer'
  clientVersion: string
  serverVersion: string
  remediation: string
}

const FEATURE_WORDING = {
  attachUpload: 'file attachments',
  attachStreamUpload: 'video attachments',
  pastedSecretFiles: 'secured pasted keys',
  vaultSecretFiles: 'vault secrets in the composer',
  sessionWorkspace: 'moving sessions between projects',
  browserRecording: 'browser recordings',
  assetUrls: 'artifact previews',
  githubMediaUrls: 'images in private pull requests',
  skillsInstall: 'skills',
  skillsSearch: 'skills',
  skillsFromSource: 'skills from GitHub and websites',
  skillsPreview: 'reading skills',
  skillsManage: 'global skill management',
  voiceModel: 'voice',
  hostLoad: 'machine load warnings',
  voiceStreaming: null,
  automations: 'automations',
  automationTargets: 'automation target sessions',
  codeIntel: 'code intelligence',
  githubProvider: 'GitHub',
  atlassianProvider: 'Atlassian',
  hostUpdates: 'update checks',
  modelProfiles: 'new models',
  gitCancelAction: 'push cancel',
} satisfies Record<HostBooleanCapability, string | null>

export function versionSkewNotice(
  hostLabel: string,
  serverVersion: string | undefined,
  capabilities: HostCapabilities | undefined,
  clientVersion: string = CLIENT_VERSION,
): VersionSkewNotice | null {
  if (!serverVersion || serverVersion === clientVersion) return null
  const direction = isOlderVersion(serverVersion, clientVersion) ? 'host-older' : 'host-newer'
  if (direction === 'host-newer') {
    return {
      direction,
      clientVersion,
      serverVersion,
      remediation: `Update or reload this client to match ${hostLabel} (${serverVersion}).`,
    }
  }
  const gated = [...new Set(
    HOST_BOOLEAN_CAPABILITY_KEYS
      .filter((key) => capabilities && capabilities[key] !== true)
      .map((key) => FEATURE_WORDING[key])
      .filter((wording): wording is string => wording !== null),
  )]
  const remediation = gated.length > 0
    ? `Update Solus on ${hostLabel} to use ${gated.join(', ')}.`
    : `Update Solus on ${hostLabel} to match this client.`
  return { direction, clientVersion, serverVersion, remediation }
}



const DISMISSALS_KEY = 'solus.versionSkewDismissals.v1'

export function skewDismissalKey(hostId: string, clientVersion: string, serverVersion: string): string {
  return `${hostId}:${clientVersion}:${serverVersion}`
}

const dismissalsSchema = forwardCompatibleArray(z.string())

function readDismissals(): string[] {
  try {
    const raw = localStorage.getItem(DISMISSALS_KEY)
    if (!raw) return []
    const decoded = dismissalsSchema.safeParse(JSON.parse(raw))
    if (decoded.success) return decoded.data
  } catch {}
  try {
    localStorage.removeItem(DISMISSALS_KEY)
  } catch {}
  return []
}

export function isSkewDismissed(dismissalKey: string): boolean {
  return readDismissals().includes(dismissalKey)
}

export function dismissSkew(dismissalKey: string): void {
  const dismissals = readDismissals()
  if (dismissals.includes(dismissalKey)) return
  dismissals.push(dismissalKey)
  try {
    localStorage.setItem(DISMISSALS_KEY, JSON.stringify(dismissals))
  } catch {}
}

export function forgetSkewDismissals(hostId: string): void {
  const kept = readDismissals().filter((entry) => !entry.startsWith(`${hostId}:`))
  try {
    localStorage.setItem(DISMISSALS_KEY, JSON.stringify(kept))
  } catch {}
}
