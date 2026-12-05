import type { CodeViewItem, FileDiffMetadata } from "@pierre/diffs";

export function structuralItemVersion<Meta>(
  current: CodeViewItem<Meta> | undefined,
  fileDiff: FileDiffMetadata,
  collapsed: boolean,
): number {
  if (current?.type !== "diff") return 0;
  if (current.fileDiff === fileDiff && (current.collapsed === true) === collapsed)
    return current.version ?? 0;
  return (current.version ?? 0) + 1;
}
