import { useListened } from "@solus-mobile/app/app-context";
import type { SessionFolderRef } from "@solus-mobile/features/sessions/session-list-layout";
import type { SolusFolderShell } from "@solus-mobile/features/threads/thread-directory";
import { normalizeProjectPathForComparison } from "@solus-mobile/lib/shared/path";
import { useMemo } from "react";

import { folderChoices } from "../layout/workspace/host-stores";

export interface ListFolderFilterOption {
  readonly key: string;
  readonly label: string;
}

export interface ListFolderScope {
  readonly key: string;
  readonly title: string;
  readonly folders: readonly SessionFolderRef[];
}

export interface ListFolderFilter {
  readonly options: readonly ListFolderFilterOption[];
  readonly selected: ListFolderScope | null;
}

export function listFolderKey(hostId: string, folderPath: string): string {
  return `${hostId}:${normalizeProjectPathForComparison(folderPath)}`;
}

function choicesOf(hostId: string | null): readonly SolusFolderShell[] {
  return hostId === null ? folderChoices.choices() : folderChoices.choicesOf(hostId);
}

function usedAt(choice: SolusFolderShell): number {
  const parsed = Date.parse(choice.folder.lastUsedAt || choice.folder.addedAt);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

interface FolderGroup extends ListFolderScope {
  readonly usedAt: number;
}

function folderGroups(choices: readonly SolusFolderShell[]): readonly FolderGroup[] {
  const groups = new Map<string, FolderGroup>();
  for (const choice of choices) {
    const key = listFolderKey(choice.hostId, choice.folder.path);
    const folder = { hostId: choice.hostId, folderPath: choice.folder.path };
    const held = groups.get(key);
    groups.set(
      key,
      held
        ? { ...held, folders: [...held.folders, folder], usedAt: Math.max(held.usedAt, usedAt(choice)) }
        : { key, title: choice.folder.folderName, folders: [folder], usedAt: usedAt(choice) },
    );
  }
  return [...groups.values()];
}

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function newestFirst(a: FolderGroup, b: FolderGroup): number {
  return b.usedAt - a.usedAt || byCodeUnit(a.title, b.title) || byCodeUnit(a.key, b.key);
}

function scopeOf(groups: readonly FolderGroup[], selectedKey: string | null): ListFolderScope | null {
  const group = selectedKey === null ? undefined : groups.find((entry) => entry.key === selectedKey);
  return group ? { key: group.key, title: group.title, folders: group.folders } : null;
}

export function readListFolderScope(hostId: string | null, selectedKey: string | null): ListFolderScope | null {
  return scopeOf(folderGroups(choicesOf(hostId)), selectedKey);
}

export function useListFolderFilter(hostId: string | null, selectedKey: string | null): ListFolderFilter {
  const choices = useListened(folderChoices.changes, () => choicesOf(hostId));
  const groups = useMemo(() => folderGroups(choices), [choices]);
  return useMemo(
    () => ({
      options: [...groups].sort(newestFirst).map((group) => ({ key: group.key, label: group.title })),
      selected: scopeOf(groups, selectedKey),
    }),
    [groups, selectedKey],
  );
}
