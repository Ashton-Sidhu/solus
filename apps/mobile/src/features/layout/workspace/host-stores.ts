import { ProjectSetup } from "@solus-mobile/features/projects/project-setup";
import { FolderChoices } from "@solus-mobile/features/workspace/folder-choices";
import { HostRows } from "@solus-mobile/features/workspace/host-rows";
import { HostsState } from "@solus-mobile/features/workspace/hosts-state";
import { networkStatus, subscribeNetworkStatus } from "@solus-mobile/platform/expo";

import { solus } from "../../../runtime";

export const hostRows = new HostRows({ registry: solus.registry, connections: solus.connections });
export const hostsState = new HostsState({
  hostRows,
  registry: solus.registry,
  threads: solus.threads,
  network: { status: networkStatus, subscribe: subscribeNetworkStatus },
});
export const folderChoices = new FolderChoices({ threads: solus.threads, hostRows });
export const projectSetup = new ProjectSetup({
  connectionFor: (hostId) => solus.connections.connection(hostId),
  connectionChanges: solus.connections.changes,
  scope: () => solus.sessionCache.scope(),
  may: (hostId, permission) => solus.connections.may(hostId, permission),
  organizationId: () => solus.account.organizationId,
  hostRows,
  threads: solus.threads,
  projects: solus.projects,
});
solus.registry.onHostRemoved((hostId) => projectSetup.forgetHost(hostId));
solus.account.changes.subscribe(() => projectSetup.forgetScope());
