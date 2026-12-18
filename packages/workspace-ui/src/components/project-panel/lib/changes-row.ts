import type { BranchChanges, GitState } from "@solus/contracts/types";

const COMPACT_LINE_COUNT = 10_000;

export function formatLineCount(count: number): string {
  return count < COMPACT_LINE_COUNT ? String(count) : `${Math.round(count / 1_000)}k`;
}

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
  let tooltip = fileCount > 0 ? filesText(fileCount) : lines ? "No changes" : undefined;
  if (lines && Math.max(lines.insertions, lines.deletions) >= COMPACT_LINE_COUNT) {
    tooltip = `${filesText(fileCount)} · +${lines.insertions} −${lines.deletions}`;
  }
  return { lines, fileCount, tooltip };
}

export function filesText(count: number): string {
  return `${count} file${count === 1 ? "" : "s"}`;
}
