import type { FeedExpansion } from "@solus-mobile/features/conversation/feed/feed-expansion";
import type { FeedRow } from "@solus-mobile/features/conversation/feed/feed-rows";

import { THREAD_WORK_ROW_MIN_HEIGHT, type deriveThreadWorkLogSizing } from "../../../lib/layout";

export type WorkRowSizing = ReturnType<typeof deriveThreadWorkLogSizing>;

export const WORK_GROUP_TOGGLE_HEIGHT = THREAD_WORK_ROW_MIN_HEIGHT;
export const TURN_FOLD_HEIGHT = 42;
export const WORK_ROW_GAP = 1;
export const WORK_GROUP_MAX_HEIGHT = 256;

const WORK_LOG_BOTTOM_MARGIN = 3.5;

export function toolDetailKey(itemId: string): string {
  return `tool-detail:${itemId}`;
}

export function workLogRowsHeight(rowCount: number, rowHeight = THREAD_WORK_ROW_MIN_HEIGHT): number {
  return rowCount * rowHeight + Math.max(0, rowCount - 1) * WORK_ROW_GAP;
}

export function collapsedWorkLogHeight(
  row: Extract<FeedRow, { kind: "tool" | "tool-group-details" }>,
): number {
  const bottomMargin = row.continuesWorkLog ? 0 : WORK_LOG_BOTTOM_MARGIN;
  if (row.kind === "tool") return bottomMargin + THREAD_WORK_ROW_MIN_HEIGHT;
  return bottomMargin + Math.min(workLogRowsHeight(row.itemIds.length), WORK_GROUP_MAX_HEIGHT);
}

export function fixedWorkRowHeight(
  row: FeedRow,
  sizing: WorkRowSizing,
  expansion: Pick<FeedExpansion, "isOpen">,
): number | undefined {
  if (sizing.fixedRowHeight === undefined) return undefined;
  switch (row.kind) {
    case "turn-fold":
    case "sending-fold":
      return TURN_FOLD_HEIGHT;
    case "tool-group":
    case "thinking":
      return WORK_GROUP_TOGGLE_HEIGHT;
    case "tool":
      return expansion.isOpen(toolDetailKey(row.itemId)) ? undefined : collapsedWorkLogHeight(row);
    case "tool-group-details":
      return row.itemIds.some((itemId) => expansion.isOpen(toolDetailKey(itemId)))
        ? undefined
        : collapsedWorkLogHeight(row);
    default:
      return undefined;
  }
}
