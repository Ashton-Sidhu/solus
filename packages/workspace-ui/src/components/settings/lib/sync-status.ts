import type { SettingConflict } from '@solus/client-core/settings-sync'
import type { DocumentSyncState } from '@solus/client-core/document-sync'
import type { PersonalSettingKey, PersonalSettingsDocument } from '@solus/contracts/settings'
import { z } from 'zod'

export interface AccountSyncSummary {
  state: DocumentSyncState
  pendingCount: number
  conflictCount: number
  error: { code: string; message: string | null } | null
}

export function accountSyncStateLabel(summary: AccountSyncSummary): string {
  switch (summary.state) {
    case 'signed-out': return 'Signed out'
    case 'paused': return 'Sync paused. Sign in again to sync your settings and agent profile.'
    case 'loading': return 'Checking your account…'
    case 'synced': return 'Synced'
    case 'pending': return summary.pendingCount === 1 ? '1 change waiting to sync' : `${summary.pendingCount} changes waiting to sync`
    case 'offline': return 'Offline. Changes sync when you reconnect.'
    case 'conflict': return summary.conflictCount === 1 ? '1 change on two devices' : `${summary.conflictCount} changes on two devices`
    case 'error': return summary.error?.message ?? 'Sync stopped. Solus tries again later.'
  }
}

const KEY_LABELS = new Map<PersonalSettingKey, string>([
  ['themeMode', 'Theme'],
  ['colorTheme', 'Color theme'],
  ['themeCss', 'Custom CSS'],
  ['activeAgent', 'Default agent'],
  ['defaultPermissionMode', 'Default permission mode'],
  ['notifications', 'Notifications'],
  ['defaultModels', 'Default models'],
  ['modelOptionsByProvider', 'Model options'],
  ['extraInstructions', 'Custom instructions'],
  ['modelInstructions', 'Model instructions'],
  ['savedReviews', 'Saved agent reviews'],
  ['savedLenses', 'Saved review lenses'],
  ['fontFamily', 'Interface font'],
  ['fontSize', 'Interface font size'],
  ['codeFontFamily', 'Code font'],
  ['codeFontSize', 'Code font size'],
  ['delegationInstructions', 'Delegation instructions'],
  ['issueSources', 'Issue sources'],
  ['textGenerationModel', 'Text-generation model'],
  ['sourceControlWriting', 'Commit and pull request writing'],
  ['worktreeBranchNaming', 'Branch names'],
  ['codebaseNaming', 'Project names'],
])

export function settingKeyLabel(key: PersonalSettingKey): string {
  return KEY_LABELS.get(key) ?? key.replace(/([A-Z])/g, ' $1').replace(/^./, (first) => first.toUpperCase())
}

const scalarSchema = z.union([z.string(), z.number(), z.boolean(), z.null()])

export function conflictSideText(side: PersonalSettingsDocument, key: PersonalSettingKey): string {
  if (!Object.hasOwn(side, key)) return 'Default'
  const scalar = scalarSchema.safeParse(side[key])
  if (!scalar.success) return 'Changed'
  const value = scalar.data
  if (value === null) return 'Off'
  const text = String(value)
  if (text === '') return 'Empty'
  return text.length > 60 ? `${text.slice(0, 57)}…` : text
}

export function conflictRows(conflicts: readonly SettingConflict[]): Array<{ key: PersonalSettingKey; label: string; mine: string; theirs: string }> {
  return conflicts.map((conflict) => ({
    key: conflict.key,
    label: settingKeyLabel(conflict.key),
    mine: conflictSideText(conflict.mine, conflict.key),
    theirs: conflictSideText(conflict.theirs, conflict.key),
  }))
}

export type AccountSyncTone = 'settled' | 'working' | 'attention' | 'stopped'

export function accountSyncTone(state: DocumentSyncState): AccountSyncTone {
  switch (state) {
    case 'synced': return 'settled'
    case 'loading':
    case 'pending':
    case 'signed-out': return 'working'
    case 'paused':
    case 'offline':
    case 'conflict': return 'attention'
    case 'error': return 'stopped'
  }
}

export function accountSyncBadge(summary: AccountSyncSummary): string {
  switch (summary.state) {
    case 'signed-out': return 'Signed out'
    case 'paused': return 'Paused'
    case 'loading': return 'Checking…'
    case 'synced': return 'Synced'
    case 'pending': return 'Syncing'
    case 'offline': return 'Offline'
    case 'conflict': return 'Needs you'
    case 'error': return 'Stopped'
  }
}
