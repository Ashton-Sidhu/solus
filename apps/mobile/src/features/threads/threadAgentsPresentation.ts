import { parseSubagentInput } from "@solus/contracts/subagent-input";
import type { AgentItem } from "@solus-mobile/features/conversation/lib/agent-cards";
import type { ToolItem } from "@solus-mobile/features/conversation/lib/tool-item";
import type { TranscriptModel } from "@solus-mobile/features/conversation/lib/transcript-model";

import { isWorkAgentActive, workAgentOf } from "./rows/work-agent";

export interface SessionTurnAgents {
  readonly agentIds: readonly string[];
  readonly showsSegment: boolean;
}

type TurnAgentsSource = Pick<
  TranscriptModel,
  "agentRows" | "agentTurnIds" | "latestPromptId" | "status"
>;

function agentTimes(item: AgentItem | ToolItem) {
  const start = item.kind === "agent" ? item.startedAt : (item.timestamp ?? null);
  const end = item.kind === "agent" ? item.settledAt : (item.completedAt ?? null);
  return { order: start ?? end ?? 0, updated: end ?? start ?? 0 };
}

export function sessionTurnAgents(model: TurnAgentsSource): SessionTurnAgents | null {
  const rows = model.agentRows;
  const [first] = rows;
  if (first === undefined) return null;
  const turnOf = (item: AgentItem | ToolItem) => model.agentTurnIds.get(item.id) || null;
  let latest = first;
  for (const row of rows) {
    if (agentTimes(row).updated > agentTimes(latest).updated) latest = row;
  }
  const turnId = turnOf(latest);
  const byAgent = new Map<string, { id: string; live: boolean; order: number }>();
  for (const row of rows) {
    const live = isWorkAgentActive(workAgentOf(row, null).status);
    if (!live && turnOf(row) !== turnId) continue;
    const key = row.kind === "agent"
      ? `session:${row.sessionId}`
      : `subagent:${row.providerTaskId ?? parseSubagentInput(row.input ?? undefined).agent_thread_id ?? row.toolId}`;
    const order = agentTimes(row).order;
    const previous = byAgent.get(key);
    if (!previous || order >= previous.order) byAgent.set(key, { id: row.id, live, order });
  }
  const agents = [...byAgent.values()]
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
  return {
    agentIds: agents.map((agent) => agent.id),
    showsSegment:
      model.status === "running" || turnId === model.latestPromptId || agents.some((agent) => agent.live),
  };
}

export function sameTurnAgents(
  left: SessionTurnAgents | null,
  right: SessionTurnAgents | null,
): boolean {
  if (left === null || right === null) return left === right;
  return (
    left.showsSegment === right.showsSegment &&
    left.agentIds.length === right.agentIds.length &&
    left.agentIds.every((id, index) => id === right.agentIds[index])
  );
}
