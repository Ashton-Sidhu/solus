import { agentActivityOfTool, type AgentActivity } from "@solus/contracts/agent-activity";
import { DOT_MARK_FOR_ACTIVITY, type DotMarkName } from "@solus/client-core/dot-marks";
import type { ToolItem } from "@solus-mobile/features/conversation/lib/tool-item";
import type { OrchestrationV2Subagent } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { m, type MessageResolver } from "../../i18n/messages";


export interface StateGlyph {
  readonly label: string;
  readonly glyphOnly?: true;
  readonly icon: AppSymbolName;
  readonly className: string;
  readonly iconTintClassName: string;
}

export const STATE_GLYPHS = {
  approval: {
    label: msg("Approval", { $context: "thread status, waiting for approval" }),
    icon: "exclamationmark.shield",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
  },
  input: {
    label: msg("Input", { $context: "thread status, waiting for user input" }),
    icon: "questionmark.bubble",
    className: "text-adaptive-indigo-600-300",
    iconTintClassName: "accent-adaptive-indigo-600-300",
  },
  limited: {
    label: msg("Limited", { $context: "thread status, usage limit reached" }),
    icon: "clock",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
  },
  failed: {
    label: msg("Failed", { $context: "thread status" }),
    glyphOnly: true,
    icon: "xmark.circle",
    className: "text-danger-foreground",
    iconTintClassName: "accent-danger-foreground",
  },
  done: {
    label: msg("Done", { $context: "thread status, turn finished" }),
    glyphOnly: true,
    icon: "checkmark.circle",
    className: "text-adaptive-emerald-700-300",
    iconTintClassName: "accent-adaptive-emerald-700-300",
  },
} as const satisfies Record<string, StateGlyph>;

export type StateGlyphName = keyof typeof STATE_GLYPHS;

export const DOT_MARK_LABEL = {
  starting: msg("Starting", { $context: "thread status, the agent starts" }),
  thinking: msg("Thinking", { $context: "thread status" }),
  reading: msg("Reading files", { $context: "thread status" }),
  editing: msg("Editing files", { $context: "thread status" }),
  running: msg("Running a command", { $context: "thread status" }),
  searching: msg("Searching", { $context: "thread status" }),
  writing: msg("Writing a reply", { $context: "thread status" }),
  working: msg("Working", { $context: "thread status" }),
  background: msg("Background work running", { $context: "thread status" }),
  offline: msg("Host offline", { $context: "thread status, the host cannot be reached" }),
  delegating: msg("Waiting on its agents", {
    $context: "thread status, the agent waits on the agents it started",
  }),
} satisfies Record<DotMarkName, string>;

export type StateMark =
  | { readonly kind: "dot"; readonly mark: DotMarkName; readonly startedAt: number | null }
  | { readonly kind: "glyph"; readonly glyph: StateGlyphName };

const glyph = (name: StateGlyphName): StateMark => ({ kind: "glyph", glyph: name });

export function agentListStateMark(status: OrchestrationV2Subagent["status"]): StateMark | null {
  switch (status) {
    case "pending":
      return { kind: "dot", mark: "starting", startedAt: null };
    case "running":
    case "waiting":
      return { kind: "dot", mark: "working", startedAt: null };
    case "completed":
    case "interrupted":
      return glyph("done");
    case "failed":
      return glyph("failed");
    case "idle":
    case "cancelled":
      return null;
  }
}

export function stateMarkLabel(mark: StateMark, resolve: MessageResolver = m): string {
  return resolve(mark.kind === "dot" ? DOT_MARK_LABEL[mark.mark] : STATE_GLYPHS[mark.glyph].label);
}

type SubagentTool = Pick<ToolItem, "status" | "timestamp" | "children" | "lastToolName">;

function subagentActivity(tool: SubagentTool): AgentActivity {
  const children = tool.children;
  if (children) {
    if (children.activity) return children.activity;
    const newestId = children.order.at(-1);
    const newest = newestId === undefined ? undefined : children.items.get(newestId);
    if (newest?.kind === "tool" && newest.status === "running") {
      return agentActivityOfTool(newest.toolName) ?? "other";
    }
    return "other";
  }
  return (tool.lastToolName && agentActivityOfTool(tool.lastToolName)) || "other";
}

export function subagentStateMark(tool: SubagentTool): StateMark {
  if (tool.status === "completed") return glyph("done");
  if (tool.status === "error") return glyph("failed");
  return {
    kind: "dot",
    mark: DOT_MARK_FOR_ACTIVITY[subagentActivity(tool)],
    startedAt: tool.timestamp ?? null,
  };
}

export function toolStateMark(tool: Pick<ToolItem, "toolName" | "status" | "timestamp">): StateMark | null {
  if (tool.status === "error") return glyph("failed");
  if (tool.status === "completed") return null;
  return {
    kind: "dot",
    mark: DOT_MARK_FOR_ACTIVITY[agentActivityOfTool(tool.toolName) ?? "other"],
    startedAt: tool.timestamp ?? null,
  };
}
