import type {
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadStreamItem,
} from "@t3tools/contracts";
import { boundedSnapshotProjection } from "@t3tools/shared/orchestrationV2BoundedSnapshot";

import { applyOrchestrationV2ProjectionEvent } from "./orchestrationV2Projection.ts";
import {
  mergeOlderHistoryIntoProjection,
  mergeOlderSubagentsIntoProjection,
} from "./threadHistoryMerge.ts";

export interface ThreadStreamState {
  readonly projection: OrchestrationV2ThreadProjection | null;
  readonly sequence: number;
  readonly partial: { readonly latestLocalTurnOrdinal: number | null } | null;
  readonly historyCursor: string | null;
}

export const initialThreadStreamState: ThreadStreamState = {
  projection: null,
  sequence: 0,
  partial: null,
  historyCursor: null,
};

export function applyThreadStreamItem(
  state: ThreadStreamState,
  item: OrchestrationV2ThreadStreamItem,
): ThreadStreamState {
  if (item.kind === "snapshot") {
    return {
      projection: boundedSnapshotProjection(item),
      sequence: item.snapshotSequence,
      partial:
        item.hasMoreHistory === true || (item.historyCursor ?? null) !== null
          ? { latestLocalTurnOrdinal: item.latestLocalTurnOrdinal ?? null }
          : null,
      historyCursor: item.hasMoreHistory === true ? (item.historyCursor ?? null) : null,
    };
  }
  if (item.kind === "synchronized" || item.sequence <= state.sequence) return state;
  if (item.kind === "unknown-event") return { ...state, sequence: item.sequence };
  const projection =
    applyOrchestrationV2ProjectionEvent(
      state.projection,
      item.event,
      state.partial === null ? undefined : { partialTimeline: true, ...state.partial },
    ) ?? state.projection;
  const turnItem = item.event.type === "turn-item.updated" ? item.event.payload : null;
  const watermark = state.partial?.latestLocalTurnOrdinal ?? null;
  return {
    ...state,
    projection,
    sequence: item.sequence,
    partial:
      state.partial !== null &&
      turnItem !== null &&
      (watermark === null || turnItem.ordinal > watermark)
        ? { latestLocalTurnOrdinal: turnItem.ordinal }
        : state.partial,
  };
}

export function applyThreadHistoryPage(
  state: ThreadStreamState,
  cursor: string,
  page: OrchestrationV2ThreadHistoryPage,
): ThreadStreamState {
  if (state.historyCursor !== cursor) return state;
  return prependThreadHistory(state, page, page.hasMoreHistory ? page.nextCursor : null);
}

export function prependThreadHistory(
  state: ThreadStreamState,
  history: Pick<OrchestrationV2ThreadHistoryPage, "items" | "subagents">,
  nextCursor: string | null,
): ThreadStreamState {
  if (state.projection === null) return state;
  return {
    ...state,
    projection: mergeOlderSubagentsIntoProjection(
      mergeOlderHistoryIntoProjection(state.projection, history.items),
      history.subagents,
    ),
    historyCursor: nextCursor,
  };
}
