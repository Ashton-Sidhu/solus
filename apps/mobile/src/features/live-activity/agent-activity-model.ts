import { agentActivityRowStatus } from "@solus/contracts/live-activity";
import { sessionExecutionStatus } from "@solus/contracts/session-execution";
import type { SessionStatus } from "@solus/contracts/types";
import {
  AGENT_ACTIVITY_MAX_ROWS,
  agentActivitySubtitle,
  isLiveAgentActivityPhase,
  type AgentActivityCard,
  type AgentActivityRow,
} from "@solus/contracts/uplink";
import {
  threadKey,
  type SolusThreadShell,
} from "@solus-mobile/features/threads/thread-directory";
import { threadTitle } from "@solus-mobile/features/threads/threadListV2";


const MAX_TITLE = 60;

export interface AgentActivityInput {
  readonly threads: readonly SolusThreadShell[];
  readonly liveStatus: ReadonlyMap<string, SessionStatus>;
  readonly awaitingApprovals?: ReadonlySet<string>;
  readonly projectTitleOf: (thread: SolusThreadShell) => string;
  readonly tracked: ReadonlyMap<string, number | null>;
  readonly now: number;
}

export interface AgentActivityState {
  readonly props: AgentActivityCard | null;
  readonly activeCount: number;
  readonly tracked: ReadonlyMap<string, number | null>;
}

function clip(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > MAX_TITLE
    ? `${oneLine.slice(0, MAX_TITLE - 1)}…`
    : oneLine;
}

export function agentActivityDeepLink(
  hostId: string,
  sessionId: string,
): string {
  return `/threads/${encodeURIComponent(hostId)}/${encodeURIComponent(sessionId)}`;
}

export function deriveAgentActivity(
  input: AgentActivityInput,
): AgentActivityState {
  const updatedAt = new Date(input.now).toISOString();
  const tracked = new Map<string, number | null>();
  const live: Array<{ thread: SolusThreadShell; status: SessionStatus }> = [];
  const settled: Array<{
    thread: SolusThreadShell;
    status: SessionStatus;
    settledAt: number;
  }> = [];
  for (const thread of input.threads) {
    const key = threadKey(thread.hostId, thread.record.sessionId);
    const execution = thread.record.execution;
    const phase =
      input.liveStatus.get(key) ??
      (execution
        ? sessionExecutionStatus(execution)
        : thread.record.status === "running"
          ? "running"
          : "completed");
    const awaitingApproval = input.liveStatus.has(key)
      ? input.awaitingApprovals?.has(key)
      : execution?.awaitingApproval;
    const status =
      phase === "awaiting_input" && awaitingApproval ? "awaiting_plan" : phase;
    if (isLiveAgentActivityPhase(agentActivityRowStatus(status).phase)) {
      live.push({ thread, status });
      tracked.set(key, null);
    } else if (input.tracked.has(key)) {
      const settledAt = input.tracked.get(key) ?? input.now;
      tracked.set(key, settledAt);
      settled.push({ thread, status, settledAt });
    }
  }
  if (live.length === 0 && settled.length === 0)
    return { props: null, activeCount: 0, tracked };
  const newest = (
    a: { thread: SolusThreadShell },
    b: { thread: SolusThreadShell },
  ) => b.thread.record.lastActivityAt - a.thread.record.lastActivityAt;
  const latestFinish = (
    a: (typeof settled)[number],
    b: (typeof settled)[number],
  ) => b.settledAt - a.settledAt || newest(a, b);
  const attentionFirst = (a: (typeof live)[number], b: (typeof live)[number]) =>
    Number(b.status === "awaiting_input" || b.status === "awaiting_plan") -
      Number(a.status === "awaiting_input" || a.status === "awaiting_plan") ||
    newest(a, b);
  const rows = [...live.sort(attentionFirst), ...settled.sort(latestFinish)]
    .slice(0, AGENT_ACTIVITY_MAX_ROWS)
    .map(
      ({ thread, status }): AgentActivityRow => ({
        hostId: thread.hostId,
        sessionId: thread.record.sessionId,
        projectTitle: clip(input.projectTitleOf(thread)),
        threadTitle: clip(threadTitle(thread.record)),
        modelTitle: clip(thread.record.model ?? ""),
        ...agentActivityRowStatus(status),
        updatedAt,
        deepLink: agentActivityDeepLink(thread.hostId, thread.record.sessionId),
      }),
    );
  return {
    props: {
      title: "Solus",
      subtitle: agentActivitySubtitle(live.length),
      activeCount: live.length,
      updatedAt,
      activities: rows,
    },
    activeCount: live.length,
    tracked,
  };
}
