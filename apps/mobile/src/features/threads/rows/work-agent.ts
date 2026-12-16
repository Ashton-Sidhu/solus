import { urgentGroupStatus, type SessionGroupStatus } from "@solus/client-core/session-groups";
import { agentCardStatus, type AgentItem } from "@solus-mobile/features/conversation/lib/agent-cards";
import type { ToolItem } from "@solus-mobile/features/conversation/lib/tool-item";
import {
  formatSubagentDisplayTitle,
  subagentCardDetail,
} from "@solus-mobile/lib/client/state/subagentDisplay";
import { parseSubagentInput, subagentTitle } from "@solus/contracts/subagent-input";
import type { AgentExchangeStatus, AgentId } from "@solus/contracts/types";

export type WorkAgentStatus =
  | "pending"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "interrupted";

const STATUS_OF = {
  dispatched: "pending",
  queued: "pending",
  running: "running",
  answered: "running",
  awaiting_input: "waiting",
  waiting_for_children: "waiting",
  rate_limited: "waiting",
  done: "completed",
  completed: "completed",
  failed: "failed",
  error: "failed",
  lost: "interrupted",
  interrupted: "interrupted",
} as const satisfies Record<AgentExchangeStatus | ToolItem["status"], WorkAgentStatus>;

const DETAIL_MAX_LENGTH = 280;

export interface WorkAgent {
  readonly id: string;
  readonly source: AgentItem | ToolItem;
  readonly title: string;
  readonly status: WorkAgentStatus;
  readonly provider: AgentId | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly detail: string | null;
  readonly startedAt: number | null;
  readonly completedAt: number | null;
}

export function isWorkAgentActive(status: WorkAgentStatus): boolean {
  return status === "pending" || status === "running" || status === "waiting";
}

function providerReport(report: string | null): string | null {
  if (!report?.startsWith("[Subagent hand-back] The text below is the final report")) return report;
  return report.replace(/^[\s\S]*?(?:\r?\n[ \t]*\r?\n|$)/, "").trim() || null;
}

function detailPreview(
  status: WorkAgentStatus,
  result: string | null,
  progress: string | null,
): string | null {
  const isSettled = !isWorkAgentActive(status);
  const detail = (isSettled ? result : progress)?.trim() || (isSettled ? progress : result)?.trim();
  if (!detail) return null;
  return subagentCardDetail(
    detail.length > DETAIL_MAX_LENGTH ? `${detail.slice(0, DETAIL_MAX_LENGTH).trimEnd()}…` : detail,
  );
}

export function workAgentOf(item: AgentItem | ToolItem, sessionProvider: AgentId | null): WorkAgent {
  if (item.kind === "agent") {
    const status = STATUS_OF[agentCardStatus(item)];
    return {
      id: item.id,
      source: item,
      title: formatSubagentDisplayTitle(item.title.trim()) || item.title,
      status,
      provider: item.provider ?? sessionProvider,
      model: item.model,
      effort: item.reasoningEffort ?? null,
      detail: detailPreview(status, item.reply, null),
      startedAt: item.startedAt > 0 ? item.startedAt : null,
      completedAt: item.settledAt,
    };
  }
  const status = STATUS_OF[item.status];
  const input = parseSubagentInput(item.input ?? undefined);
  return {
    id: item.id,
    source: item,
    title: formatSubagentDisplayTitle(subagentTitle(item.input ?? undefined)),
    status,
    provider: sessionProvider,
    model: input.model ?? null,
    effort: input.reasoning_effort ?? null,
    detail: detailPreview(status, providerReport(item.report), item.progress?.message ?? null),
    startedAt: item.timestamp ?? null,
    completedAt: item.completedAt ?? null,
  };
}

export function workAgentsElapsedMs(
  agents: ReadonlyArray<Pick<WorkAgent, "status" | "startedAt" | "completedAt">>,
  nowMs: number,
): number | null {
  const starts = agents.flatMap((agent) => (agent.startedAt === null ? [] : [agent.startedAt]));
  if (starts.length === 0) return null;
  const isLive = agents.some((agent) => isWorkAgentActive(agent.status));
  if (!isLive && agents.some((agent) => agent.completedAt === null)) return null;
  const ends = agents.flatMap((agent) => (agent.completedAt === null ? [] : [agent.completedAt]));
  const duration = (isLive ? nowMs : Math.max(...ends)) - Math.min(...starts);
  return duration > 0 ? duration : null;
}

export function workAgentsSummaryStatus(agents: readonly WorkAgent[]): SessionGroupStatus | null {
  let status: SessionGroupStatus | null = null;
  let finished = false;
  for (const agent of agents) {
    if (agent.status === "completed" || agent.status === "interrupted") {
      finished = true;
      continue;
    }
    const state = agent.source.kind === "agent" ? agentCardStatus(agent.source) : null;
    const next = state === "awaiting_input" ? "question" : state === "rate_limited" ? "limit"
      : agent.status === "failed" ? "error" : agent.status === "pending" ? "starting"
      : agent.status === "waiting" ? "background" : "running";
    status = urgentGroupStatus(status, next);
  }
  return status ?? (finished ? "finished" : null);
}
