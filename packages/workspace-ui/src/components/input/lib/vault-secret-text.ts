import { onePasswordReferenceParts, pastedSecretNameFor, pastedSecretReference } from '@solus/contracts/pasted-secrets'
import { primaryFieldName, type VaultItem } from '@solus/contracts/vault-items'
import { matchesSearch } from '../../../lib/search-match'

export interface VaultSecret {
  id: number
  name: string
  source: string
  file: string
}

export function withVaultSecretLines(text: string, secrets: readonly VaultSecret[]): string {
  if (secrets.length === 0) return text
  const lines = secrets.map((secret) => pastedSecretReference(secret.name, secret.file)).join('\n')
  return text ? `${text}\n\n${lines}` : lines
}

export function shownVaultItems(items: readonly VaultItem[], query: string): VaultItem[] {
  return items.filter((item) => matchesSearch([item.name, ...item.fieldNames].join(' '), query))
}

export function itemFieldOf(item: VaultItem, field: string | null): string | null {
  return field && item.fieldNames.includes(field) ? field : primaryFieldName(item.fieldNames)
}

export function itemSecretName(item: VaultItem, field: string | null): string {
  const chosen = itemFieldOf(item, field)
  return chosen && chosen !== primaryFieldName(item.fieldNames) ? pastedSecretNameFor(item.name, chosen) : pastedSecretNameFor(item.name)
}

export function referenceSecretName(reference: string): string | null {
  const parts = onePasswordReferenceParts(reference)
  return parts ? pastedSecretNameFor(parts.item, parts.field) : null
}

export function referenceSourceText(reference: string): string {
  const parts = onePasswordReferenceParts(reference)
  return parts ? `1Password · ${parts.item}` : '1Password'
}

export function itemSourceText(item: VaultItem, field: string | null): string {
  return item.fieldNames.length > 1 && field ? `${item.name} · ${field}` : item.name
}
