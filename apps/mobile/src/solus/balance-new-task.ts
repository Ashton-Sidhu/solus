import { checkBalancedHost, hostBalancePreference } from "@solus/client-core/host-balance";
import { awaitsManagedCompute } from "@solus/client-core/known-host";
import { isChat } from "@solus/contracts/chat";
import { hostQueryScope } from "../state/host-query-scope";
import { solus } from "./runtime";

export function newTaskCheckouts(environmentId: string, projectId: string) {
  if (isChat(projectId)) {
    return [
      { environmentId, projectId },
      ...solus.registry.hosts().filter(host => host.id !== environmentId)
        .map(host => ({ environmentId: host.id, projectId })),
    ];
  }
  const entries = solus.threads.projects();
  const home = entries.find(entry => entry.hostId === environmentId && entry.project.path === projectId);
  const repositoryKey = home?.project.repositoryKey;
  const matches = repositoryKey ? entries.filter(entry =>
    entry.project.repositoryKey === repositoryKey && entry.hostId !== environmentId,
  ).map(entry => ({ environmentId: entry.hostId, projectId: entry.project.path })) : [];
  return [{ environmentId, projectId }, ...matches];
}

export async function balanceNewTask<T extends { environmentId: string }>(
  targets: readonly T[],
): Promise<T | undefined> {
  const { hostBalancing, activeAgent } = solus.personal.current();
  const candidates = new Map<string, { target: T; scope: string }>();
  const hosts = targets.flatMap((target) => {
    const hostId = target.environmentId;
    if (candidates.has(hostId)) return [];
    const host = solus.registry.host(hostId);
    if (!host || awaitsManagedCompute(host.uplink) || solus.connections.state(hostId)?.readiness !== "ready") return [];
    const connection = solus.connections.connection(hostId);
    if (!connection || !solus.connections.may(hostId, "host.sessions.start")) return [];
    const preference = hostBalancePreference(hostBalancing, host);
    const agents = connection.facts.value("machine")?.agents;
    if (preference === "manual" || (agents && !agents.some(agent => agent.id === activeAgent && agent.available !== false))) return [];
    candidates.set(hostId, { target, scope: hostQueryScope(hostId) });
    return [{ hostId, preference, read: () => connection.api.hostResources() }];
  });
  const chosen = await checkBalancedHost(hosts);
  if (!chosen) return undefined;
  const candidate = candidates.get(chosen);
  if (candidate && candidate.scope === hostQueryScope(chosen) &&
    solus.personal.current().hostBalancing === hostBalancing) return candidate.target;
  return undefined;
}
