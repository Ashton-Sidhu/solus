import { useListened } from "@solus-mobile/app/app-context";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { useCallback, useMemo, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { solus } from "../../runtime";
import {
  forgetArchivedSession,
  refreshArchivedSessions,
  useArchivedSessions,
  useArchiveHosts,
} from "./archived-sessions";
import { ArchivedThreadsScreen } from "./ArchivedThreadsScreen";
import { buildArchivedSessionGroups, type ArchivedSessionSortOrder } from "./archivedThreadList";

async function unarchiveSession(hostId: string, sessionId: string): Promise<void> {
  solus.sessionList.noteRowAction(hostId);
  const result = await settle(() => solus.threadList.setArchived(hostId, sessionId, false));
  if (result.ok) forgetArchivedSession(hostId, sessionId);
  else {
    Dialog.alert(
      "Could not update the session",
      errorDisplayMessage(result.error, m) ?? String(result.error),
    );
  }
}

export function ArchivedThreadsRouteScreen() {
  const hosts = useArchiveHosts();
  const folders = useListened(solus.threads.changes, solus.threads.folders);
  const projects = useListened(solus.projects.changes, () => solus.projects.projects());
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<ArchivedSessionSortOrder>("newest");
  const connectedHostIds = useMemo(
    () => hosts.filter((host) => host.isConnected).map((host) => host.hostId),
    [hosts],
  );
  const hostLabels = useMemo(() => new Map(hosts.map((host) => [host.hostId, host.label])), [hosts]);
  const projectNames = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects]);
  const folderTitles = useMemo(
    () => new Map(folders.map((folder) => [folder.key, folder.folder.folderName])),
    [folders],
  );
  const archived = useArchivedSessions(connectedHostIds);
  const groups = useMemo(
    () =>
      buildArchivedSessionGroups({
        hosts: archived.hosts,
        hostLabels,
        folderTitles,
        projectNames,
        hostId: selectedHostId,
        searchQuery,
        sortOrder,
      }),
    [archived.hosts, folderTitles, hostLabels, projectNames, searchQuery, selectedHostId, sortOrder],
  );
  const refresh = useCallback(() => refreshArchivedSessions(connectedHostIds), [connectedHostIds]);
  const error =
    connectedHostIds.length === 0
      ? "Connect to a host to see archived sessions."
      : archived.hasFailed
        ? "Failed to load archived threads."
        : null;
  return (
    <ArchivedThreadsScreen
      hosts={hosts}
      error={error}
      groups={groups}
      isLoading={archived.isLoading}
      onHostChange={setSelectedHostId}
      onRefresh={refresh}
      onSearchQueryChange={setSearchQuery}
      onSortOrderChange={setSortOrder}
      onUnarchive={unarchiveSession}
      searchQuery={searchQuery}
      selectedHostId={selectedHostId}
      sortOrder={sortOrder}
    />
  );
}
