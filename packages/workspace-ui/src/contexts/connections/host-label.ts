import type { KnownHostUplink } from '@solus/client-core/known-host'

export const CLOUD_HOST_LABEL = 'Cloud host'
export const SOLUS_CLOUD_LABEL = 'Solus Cloud'

export function hostRowLabel(
  saved: { label: string; hasUserLabel?: boolean; uplink?: Pick<KnownHostUplink, 'kind'> },
  reportedName: string | undefined,
): string {
  if (saved.hasUserLabel) return saved.label
  if (saved.uplink?.kind === 'cloud') {
    return saved.label && saved.label !== reportedName ? saved.label : CLOUD_HOST_LABEL
  }
  return reportedName || saved.label
}
