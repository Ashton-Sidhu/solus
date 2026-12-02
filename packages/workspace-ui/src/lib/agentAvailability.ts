import type { AgentId, AgentMetadata } from "@solus/contracts/types";
import { isModelPickerAgentVisible } from "@solus/client-core/model-picker-agents";
import { needsOnlyConnection } from "@solus/contracts/provider-instance-models";

export interface AgentAvailabilityRow {
  id: AgentId;
  label: string;
  enabled: boolean;
  /** Selectable, but the person must connect it before a turn runs (`needsOnlyConnection`). */
  locked: boolean;
  reason: string;
}

const FALLBACK_LABELS = {
  "claude-code": "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  replay: "Replay (dev)",
  antigravity: "Google Antigravity",
} satisfies Record<AgentId, string>;

export function agentLabel(
  agentId: AgentId,
  metadataByAgent: Record<string, AgentMetadata | null> = {},
): string {
  return metadataByAgent[agentId]?.label ?? FALLBACK_LABELS[agentId] ?? "Claude Code";
}

export function buildAgentAvailabilityRows(
  metadataByAgent: Record<string, AgentMetadata | null>,
  isDevelopment = false,
): AgentAvailabilityRow[] {
  return Object.values(metadataByAgent)
    .filter((agent) => agent !== null)
    .filter((agent) => isModelPickerAgentVisible(agent.id, isDevelopment))
    .map((agent) => {
      const locked = needsOnlyConnection(agent);
      return {
        id: agent.id,
        label: agent.label,
        enabled: agent.available === true || locked,
        locked,
        reason: agent.unavailableReason ?? `${agent.label} is not installed`,
      };
    });
}
