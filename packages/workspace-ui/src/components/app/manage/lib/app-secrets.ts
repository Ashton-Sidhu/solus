import type { AppSecretState } from '@solus/contracts/apps'


export function secretVaultSummary(secrets: readonly Pick<AppSecretState, 'isSet'>[], hostLabel: string): string {
  const set = secrets.filter((secret) => secret.isSet).length
  return `${set} of ${secrets.length} ${secrets.length === 1 ? 'has' : 'have'} a value · in the secret store on ${hostLabel}`
}

export function missingSecretNames(secrets: readonly Pick<AppSecretState, 'name' | 'isSet'>[]): string[] {
  return secrets.filter((secret) => !secret.isSet).map((secret) => secret.name)
}
