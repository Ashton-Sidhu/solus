import { parseSubagentInput } from "@solus/contracts/subagent-input";
import type { AgentItem } from "@solus-mobile/features/conversation/lib/agent-cards";
import type { ToolItem } from "@solus-mobile/features/conversation/lib/tool-item";
import type { TranscriptModel } from "@solus-mobile/features/conversation/lib/transcript-model";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import { isWorkAgentActive, workAgentOf } from "./rows/work-agent";

export interface SessionAgentsSegment {
  readonly label: string;
  readonly accessibilityLabel: string;
}

export interface SessionTurnAgents {
  readonly agentIds: readonly string[];
  readonly liveCount: number;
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
  const liveCount = agents.filter((agent) => agent.live).length;
  return {
    agentIds: agents.map((agent) => agent.id),
    liveCount,
    showsSegment: model.status === "running" || turnId === model.latestPromptId || liveCount > 0,
  };
}

export function sameTurnAgents(
  left: SessionTurnAgents | null,
  right: SessionTurnAgents | null,
): boolean {
  if (left === null || right === null) return left === right;
  return (
    left.liveCount === right.liveCount &&
    left.showsSegment === right.showsSegment &&
    left.agentIds.length === right.agentIds.length &&
    left.agentIds.every((id, index) => id === right.agentIds[index])
  );
}

export function sessionAgentsSegment(
  turn: SessionTurnAgents | null,
  resolve: MessageResolver,
): SessionAgentsSegment | null {
  if (turn === null || !turn.showsSegment) return null;
  const total = turn.agentIds.length;
  const live = turn.liveCount;
  if (live > 0) {
    return {
      label: `${live}/${total}`,
      accessibilityLabel: resolve(
        msg(
          "{total, plural, one {{live} of {total} agent working} other {{live} of {total} agents working}}",
          { live, total },
        ),
      ),
    };
  }
  return {
    label: resolve(msg("{count} done", { count: total })),
    accessibilityLabel: resolve(
      msg("{count, plural, one {{count} agent done} other {{count} agents done}}", {
        count: total,
      }),
    ),
  };
}
