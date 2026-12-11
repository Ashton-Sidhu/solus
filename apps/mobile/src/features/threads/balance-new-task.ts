import { checkBalancedHost, hostBalancePreference } from "@solus/client-core/host-balance";
import { awaitsManagedCompute } from "@solus/client-core/known-host";
import { isChat } from "@solus/contracts/chat";

import { solus } from "../../runtime";
import { hostReadScope } from "./session-screen-answers";

export interface NewTaskCheckout {
  readonly hostId: string;
  readonly folderPath: string;
}

export function newTaskCheckouts(hostId: string, folderPath: string): NewTaskCheckout[] {
  if (isChat(folderPath)) {
    return [
      { hostId, folderPath },
      ...solus.registry
        .hosts()
        .filter((host) => host.id !== hostId)
        .map((host) => ({ hostId: host.id, folderPath })),
    ];
  }
  const entries = solus.threads.folders();
  const home = entries.find((entry) => entry.hostId === hostId && entry.folder.path === folderPath);
  const repositoryKey = home?.folder.repositoryKey;
  const matches = repositoryKey
    ? entries
        .filter((entry) => entry.folder.repositoryKey === repositoryKey && entry.hostId !== hostId)
        .map((entry) => ({ hostId: entry.hostId, folderPath: entry.folder.path }))
    : [];
  return [{ hostId, folderPath }, ...matches];
}

export async function balanceNewTask<T extends { readonly hostId: string }>(
  targets: readonly T[],
): Promise<T | undefined> {
  const { hostBalancing, activeAgent } = solus.personal.current();
  const candidates = new Map<string, { target: T; scope: string }>();
  const hosts = targets.flatMap((target) => {
    const hostId = target.hostId;
    if (candidates.has(hostId)) return [];
    const host = solus.registry.host(hostId);
    if (
      !host ||
      awaitsManagedCompute(host.uplink) ||
      solus.connections.state(hostId)?.readiness !== "ready"
    )
      return [];
    const connection = solus.connections.connection(hostId);
    if (!connection || !solus.connections.may(hostId, "host.sessions.start")) return [];
    const preference = hostBalancePreference(hostBalancing, host);
    const agents = connection.facts.value("machine")?.agents;
    if (
      preference === "manual" ||
      (agents && !agents.some((agent) => agent.id === activeAgent && agent.available !== false))
    )
      return [];
    candidates.set(hostId, { target, scope: hostReadScope(hostId) });
    return [{ hostId, preference, read: () => connection.api.hostResources() }];
  });
  const chosen = await checkBalancedHost(hosts);
  if (!chosen) return undefined;
  const candidate = candidates.get(chosen);
  if (
    candidate &&
    candidate.scope === hostReadScope(chosen) &&
    solus.personal.current().hostBalancing === hostBalancing
  )
    return candidate.target;
  return undefined;
}
