import type { PendingReviewComment } from "@solus-mobile/features/prs/lib/pull-request-review-draft";
import type { DraftReviewComment, ReviewThread } from "@solus/contracts/providers";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import type { NativeReviewDiffRow } from "../diffs/nativeReviewDiffSurface";
import type { NativeReviewDiffData } from "../review/nativeReviewDiffAdapter";

export type ReviewPosition = Pick<DraftReviewComment, "line" | "side">;

export function reviewPosition(row: NativeReviewDiffRow): ReviewPosition | null {
  if (row.kind !== "line") return null;
  if (row.change === "add" && row.newLineNumber) return { line: row.newLineNumber, side: "RIGHT" };
  if (row.change === "delete" && row.oldLineNumber) return { line: row.oldLineNumber, side: "LEFT" };
  if (row.oldLineNumber && row.newLineNumber) return { line: row.newLineNumber, side: "RIGHT" };
  return null;
}
export function discussionCommentCountLabel(count: number, resolve: MessageResolver = m) {
  return resolve(msg("{count, plural, one {{count} comment} other {{count} comments}}", { count }));
}
export function reviewPositionLabel(position: ReviewPosition, resolve: MessageResolver = m) {
  const { line } = position;
  return position.side === "LEFT"
    ? resolve(msg("Old line {line}", { line }))
    : resolve(msg("Line {line}", { line }));
}
export function annotatePullRequestDiff(
  data: NativeReviewDiffData,
  threads: readonly ReviewThread[],
  drafts: readonly PendingReviewComment[],
  headSha: string | undefined,
  resolve: MessageResolver = m,
): NativeReviewDiffData {
  if (threads.length === 0 && drafts.length === 0) return data;
  const anchors = new Map<string, NativeReviewDiffRow[]>();
  const firstByPath = new Map<string, NativeReviewDiffRow>();
  const lines = new Map<string, NativeReviewDiffRow>();
  const paths = new Map(data.files.map((file) => [file.id, file.path]));
  for (const original of data.rows) {
    const row = {
      ...original,
      filePath: original.filePath ?? (original.fileId ? paths.get(original.fileId) : undefined),
    };
    if (row.kind === "file" && row.filePath) firstByPath.set(row.filePath, row);
    if (row.kind !== "line" || !row.filePath) continue;
    if (row.oldLineNumber)
      lines.set(JSON.stringify([row.filePath, "LEFT", row.oldLineNumber]), row);
    if (row.newLineNumber)
      lines.set(JSON.stringify([row.filePath, "RIGHT", row.newLineNumber]), row);
  }
  const attach = (
    anchor: NativeReviewDiffRow | undefined,
    id: string,
    body: string,
    label: string,
  ) => {
    if (!anchor) return;
    const rows = anchors.get(anchor.id) ?? [];
    rows.push({
      kind: "comment",
      id,
      fileId: anchor.fileId,
      filePath: anchor.filePath,
      commentText: body,
      commentRangeLabel: label,
    });
    anchors.set(anchor.id, rows);
  };
  for (const thread of threads) {
    if (thread.isOutdated) continue;
    const anchor =
      thread.line === null
        ? firstByPath.get(thread.filePath)
        : lines.get(JSON.stringify([thread.filePath, thread.side, thread.line]));
    const first = thread.comments[0];
    attach(
      anchor,
      `discussion:${thread.id}`,
      `${first?.author || resolve(msg("Discussion"))}${
        thread.isResolved
          ? ` · ${resolve(msg("Resolved", { $context: "review thread state" }))}`
          : ""
      }\n${first?.body ?? ""}\n${resolve(
        msg(
          "{count, plural, one {{count} comment · Tap to open} other {{count} comments · Tap to open}}",
          { count: thread.comments.length },
        ),
      )}`,
      thread.line === null ? "file" : String(thread.line),
    );
  }
  for (const draft of drafts) {
    if (draft.headSha !== headSha) continue;
    attach(
      lines.get(JSON.stringify([draft.path, draft.side, draft.line])),
      `draft:${draft.id}`,
      `${resolve(msg("Pending review · Tap to edit"))}\n${draft.body}`,
      String(draft.line),
    );
  }
  return { ...data, rows: data.rows.flatMap((row) => [row, ...(anchors.get(row.id) ?? [])]) };
}
