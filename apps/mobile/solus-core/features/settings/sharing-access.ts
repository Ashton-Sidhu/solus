
export interface SharingAccessHost {
  readonly id: string;
  readonly label: string;
}

export function sharingAccessHosts(
  environments: readonly {
    readonly environmentId: string;
    readonly environmentLabel: string;
    readonly connectionState: string;
  }[],
): SharingAccessHost[] {
  return environments
    .filter((environment) => environment.connectionState === "connected")
    .map((environment) => ({ id: environment.environmentId, label: environment.environmentLabel }));
}

export function sharingAccessHost(
  hosts: readonly SharingAccessHost[],
  preferred: {
    readonly chosen: string | null;
    readonly linked: string | null;
    readonly scoped: string | null;
  },
): string | null {
  for (const id of [preferred.chosen, preferred.linked, preferred.scoped]) {
    if (id !== null && hosts.some((host) => host.id === id)) return id;
  }
  return hosts[0]?.id ?? null;
}
