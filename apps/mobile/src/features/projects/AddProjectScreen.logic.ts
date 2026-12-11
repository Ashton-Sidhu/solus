import type { HostReadiness } from "@solus/client-core/host-readiness";

export function resolveAddProjectHost<
  T extends { readonly hostId: string; readonly readiness: HostReadiness },
>(hostOptions: ReadonlyArray<T>, requestedHostId: string | null): T | null {
  return (
    hostOptions.find(
      (host) =>
        host.readiness === "ready" && (requestedHostId === null || host.hostId === requestedHostId),
    ) ?? null
  );
}
