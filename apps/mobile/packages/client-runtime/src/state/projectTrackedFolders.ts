import {
  PROJECT_TRACKED_FOLDERS_MAX,
  type ProjectTrackedFolder,
  type WorkspaceScannedFolder,
} from "@t3tools/contracts";

export function suggestedTrackedFolders(
  tracked: ReadonlyArray<ProjectTrackedFolder>,
  scanned: ReadonlyArray<WorkspaceScannedFolder>,
): ReadonlyArray<ProjectTrackedFolder> {
  const seen = new Set(tracked.map((folder) => folder.path));
  return scanned.flatMap((folder) => {
    if (folder.source !== "code-workspace" || seen.has(folder.path)) return [];
    seen.add(folder.path);
    return [{ path: folder.path, name: folder.name.slice(0, 128).trim() || folder.path }];
  });
}

export function appendTrackedFolders(
  tracked: ReadonlyArray<ProjectTrackedFolder>,
  added: ReadonlyArray<ProjectTrackedFolder>,
): ReadonlyArray<ProjectTrackedFolder> | null {
  const seen = new Set(tracked.map((folder) => folder.path));
  const next = [...tracked];
  for (const folder of added) {
    if (seen.has(folder.path)) continue;
    seen.add(folder.path);
    next.push(folder);
  }
  return next.length > PROJECT_TRACKED_FOLDERS_MAX ? null : next;
}
