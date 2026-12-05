import type { BranchChanges, GitState } from "@solus/contracts/types";

export interface ChangesRow {
  lines?: BranchChanges;
  fileCount: number;
  tooltip?: string;
}

export function changesRow(status: GitState | null | undefined): ChangesRow {
  if (!status) return { fileCount: 0 };
  const lines = status.branchChanges;
  const fileCount = lines?.fileCount ??
    (!status.headSha || !status.branch ? status.uncommittedChanges.fileCount : 0);
  return {
    lines,
    fileCount,
    tooltip: fileCount > 0 ? filesText(fileCount) : lines ? "No changes" : undefined,
  };
}

export function filesText(count: number): string {
  return `${count} file${count === 1 ? "" : "s"}`;
}
