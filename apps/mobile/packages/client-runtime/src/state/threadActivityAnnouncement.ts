import type { OrchestrationV2Run, OrchestrationV2RunStatus, RunId } from "@t3tools/contracts";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

export type ThreadActivityStatus = "working" | "approval" | "input" | "idle";

export const THREAD_STATUS_TEXT = {
  working: msg("Working"),
  approval: msg("Needs approval"),
  input: msg("Needs your input"),
  done: msg("Done"),
  failed: msg("Failed"),
  stopped: msg("Stopped"),
} as const;

export interface ThreadActivitySnapshot {
  readonly status: ThreadActivityStatus;
  readonly requestId: string | null;
  readonly runId: RunId | null;
  readonly runStatus: OrchestrationV2RunStatus | null;
}

export interface ThreadAnnouncementMemory {
  readonly snapshot: ThreadActivitySnapshot;
  readonly turnRunId: RunId | "unknown" | null;
  readonly settledRunId: RunId | null;
  readonly idleRunId: RunId | null;
}

const ACTIVE_RUN_STATUSES: ReadonlySet<OrchestrationV2RunStatus | null> = new Set([
  "preparing",
  "starting",
  "running",
  "waiting",
]);

const STARTING_RUN_STATUSES: ReadonlySet<OrchestrationV2RunStatus | null> = new Set([
  "queued",
  "preparing",
  "starting",
]);

export function runOutcomeText(
  status: OrchestrationV2RunStatus | null,
  resolve: MFunctionType = mFallback,
): string | null {
  switch (status) {
    case "completed":
      return resolve(THREAD_STATUS_TEXT.done);
    case "failed":
      return resolve(THREAD_STATUS_TEXT.failed);
    case "interrupted":
    case "cancelled":
      return resolve(THREAD_STATUS_TEXT.stopped);
    default:
      return null;
  }
}

interface RunState {
  readonly runId: RunId;
  readonly status: OrchestrationV2RunStatus;
}

export function isDetailBehindShell(detailRun: RunState | null, shellRun: RunState | null) {
  return (
    shellRun !== null &&
    (detailRun?.runId !== shellRun.runId || detailRun.status !== shellRun.status)
  );
}

export function announcedRun(
  activityRun: (RunState & { readonly startedAt: string | null }) | null,
  runs: ReadonlyArray<OrchestrationV2Run>,
): RunState | null {
  if (activityRun?.status !== "cancelled" || activityRun.startedAt !== null) return activityRun;
  const run = latestExecutedRun(runs);
  return run === null ? null : { runId: run.id, status: run.status };
}

export function nextThreadAnnouncement(
  previous: ThreadAnnouncementMemory | null,
  next: ThreadActivitySnapshot,
  resolve: MFunctionType = mFallback,
): { readonly memory: ThreadAnnouncementMemory; readonly announcement: string | null } {
  const idle = next.status === "idle";
  const idleRunId =
    idle && !STARTING_RUN_STATUSES.has(next.runStatus) ? next.runId : (previous?.idleRunId ?? null);
  const newRunId =
    !idle && ACTIVE_RUN_STATUSES.has(next.runStatus) && next.runId !== idleRunId
      ? next.runId
      : null;

  if (previous === null) {
    return {
      memory: {
        snapshot: next,
        turnRunId: idle ? null : (newRunId ?? "unknown"),
        settledRunId: runOutcomeText(next.runStatus) === null ? null : next.runId,
        idleRunId,
      },
      announcement: null,
    };
  }
  const memory = { ...previous, snapshot: next, idleRunId };
  const { turnRunId } = previous;

  if (!idle) {
    const turnStarted =
      turnRunId === null ||
      (newRunId !== null && turnRunId !== "unknown" && newRunId !== turnRunId);
    const nextTurnRunId =
      turnStarted || turnRunId === "unknown" ? (newRunId ?? "unknown") : turnRunId;
    const announcement =
      next.status === "approval"
        ? previous.snapshot.status === "approval" && previous.snapshot.requestId === next.requestId
          ? null
          : resolve(THREAD_STATUS_TEXT.approval)
        : next.status === "input"
          ? previous.snapshot.status === "input" && previous.snapshot.requestId === next.requestId
            ? null
            : resolve(THREAD_STATUS_TEXT.input)
          : turnStarted
            ? resolve(THREAD_STATUS_TEXT.working)
            : null;
    return { memory: { ...memory, turnRunId: nextTurnRunId }, announcement };
  }

  const outcome = runOutcomeText(next.runStatus, resolve);
  if (turnRunId === null) {
    const settledRunId = outcome === null ? previous.settledRunId : next.runId;
    return { memory: { ...memory, settledRunId }, announcement: null };
  }
  if (next.runStatus === "rolled_back") {
    return { memory: { ...memory, turnRunId: null, settledRunId: next.runId }, announcement: null };
  }
  if (outcome === null) return { memory, announcement: null };
  if (next.runId === previous.settledRunId) {
    return { memory: { ...memory, turnRunId: null }, announcement: null };
  }
  if (turnRunId === "unknown" && next.runId === previous.idleRunId) {
    return { memory: { ...memory, settledRunId: next.runId }, announcement: null };
  }
  return {
    memory: { ...memory, turnRunId: null, settledRunId: next.runId },
    announcement: outcome,
  };
}
