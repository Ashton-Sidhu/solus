export interface SharingAccessHost {
  readonly id: string
  readonly label: string
}

export function sharingAccessHosts(
  rows: readonly { readonly hostId: string; readonly label: string; readonly readiness: string }[],
): SharingAccessHost[] {
  return rows.filter((row) => row.readiness === 'ready').map((row) => ({ id: row.hostId, label: row.label }))
}

export function sharingAccessHost(
  hosts: readonly SharingAccessHost[],
  preferred: {
    readonly chosen: string | null
    readonly linked: string | null
    readonly scoped: string | null
  },
): string | null {
  for (const id of [preferred.chosen, preferred.linked, preferred.scoped]) {
    if (id !== null && hosts.some((host) => host.id === id)) return id
  }
  return hosts[0]?.id ?? null
}
