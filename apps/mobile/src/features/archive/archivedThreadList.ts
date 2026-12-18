import { hostPathBaseName } from "@solus/contracts/host-path";
import type { SessionRecord } from "@solus/contracts/types";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { foldSearchQuery, rankSearchItems, scoreThreadSearch } from "@solus-mobile/lib/shared/paletteSearch";

export type ArchivedSessionSortOrder = "newest" | "oldest";

export interface ArchivedHostRecords {
  readonly hostId: string;
  readonly records: ReadonlyArray<SessionRecord>;
}

export interface ArchivedSessionGroup {
  readonly key: string;
  readonly hostId: string;
  readonly hostLabel: string | null;
  readonly folderPath: string;
  readonly folderTitle: string;
  readonly records: ReadonlyArray<SessionRecord>;
}

export function archivedSessionTitle(record: SessionRecord): string {
  return record.customTitle || record.title || "New session";
}

export function archivedAtOf(record: SessionRecord): number {
  return record.view?.archivedAt ?? record.lastActivityAt;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function includesQuery(value: string | null, query: string): boolean {
  return value?.toLocaleLowerCase().includes(query) ?? false;
}

export function buildArchivedSessionGroups(input: {
  readonly hosts: ReadonlyArray<ArchivedHostRecords>;
  readonly hostLabels: ReadonlyMap<string, string>;
  readonly folderTitles: ReadonlyMap<string, string>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly hostId: string | null;
  readonly searchQuery: string;
  readonly sortOrder: ArchivedSessionSortOrder;
}): ReadonlyArray<ArchivedSessionGroup> {
  const query = input.searchQuery.trim().toLocaleLowerCase();
  const foldedQuery = foldSearchQuery(input.searchQuery);
  const direction = input.sortOrder === "newest" ? -1 : 1;
  const groups: ArchivedSessionGroup[] = [];

  for (const host of input.hosts) {
    if (input.hostId !== null && input.hostId !== host.hostId) continue;
    const hostLabel = input.hostLabels.get(host.hostId) ?? null;
    const recordsByFolder = new Map<string, SessionRecord[]>();
    for (const record of host.records) {
      const folderPath = record.projectRoot || record.projectPath || "~";
      const records = recordsByFolder.get(folderPath);
      if (records) records.push(record);
      else recordsByFolder.set(folderPath, [record]);
    }

    for (const [folderPath, folderRecords] of recordsByFolder) {
      const key = threadKey(host.hostId, folderPath);
      const folderTitle =
        input.folderTitles.get(key) ??
        (folderPath === "~" ? "Home folder" : hostPathBaseName(folderPath) || folderPath);
      const isGroupMatch =
        query.length === 0 ||
        includesQuery(folderTitle, query) ||
        includesQuery(folderPath, query) ||
        includesQuery(hostLabel, query);
      const matching = isGroupMatch
        ? folderRecords
        : rankSearchItems(folderRecords, (record, options) => {
            const projectTitle = record.projectId ? input.projectNames.get(record.projectId) : null;
            if (includesQuery(projectTitle ?? null, query) || includesQuery(record.projectPath, query)) {
              return { score: 1, quality: 1, strong: true };
            }
            return scoreThreadSearch(
              foldedQuery,
              {
                id: record.sessionId,
                title: archivedSessionTitle(record),
                projectTitle,
                branch: record.branch,
                activityAt: record.lastActivityAt,
              },
              0,
              { ...options, picks: false },
            );
          }).map(({ item }) => item);
      if (matching.length === 0) continue;

      groups.push({
        key,
        hostId: host.hostId,
        hostLabel,
        folderPath,
        folderTitle,
        records: [...matching].sort(
          (left, right) =>
            direction * (archivedAtOf(left) - archivedAtOf(right)) ||
            compareText(archivedSessionTitle(left), archivedSessionTitle(right)) ||
            compareText(left.sessionId, right.sessionId),
        ),
      });
    }
  }

  return groups.sort(
    (left, right) =>
      direction * (archivedAtOf(left.records[0]!) - archivedAtOf(right.records[0]!)) ||
      compareText(left.folderTitle, right.folderTitle) ||
      compareText(left.key, right.key),
  );
}
