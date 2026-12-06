import type { KnownHostUplink } from './known-host'

export const CLOUD_HOST_LABEL = 'Cloud host'

export interface NamedHost {
  label: string
  hasUserLabel?: boolean
  uplink?: Pick<KnownHostUplink, 'kind'>
}

export function hostName(saved: NamedHost | null | undefined, reportedName: string | undefined): string | undefined {
  if (!saved) return reportedName || undefined
  if (saved.hasUserLabel) return saved.label
  if (saved.uplink?.kind === 'cloud') {
    return saved.label && saved.label !== reportedName ? saved.label : CLOUD_HOST_LABEL
  }
  return reportedName || saved.label
}
