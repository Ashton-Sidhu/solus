import type { AgentItem } from "@solus-mobile/features/conversation/lib/agent-cards";
import type { TurnFoldRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import type { ToolItem } from "@solus-mobile/features/conversation/lib/tool-item";
import type { ReactNode } from "react";
import type { ColorValue } from "react-native";

import type { WorkRowSizing } from "./work-sizing";

export interface WorkRowEnvironment {
  readonly iconSubtleColor: ColorValue;
  readonly screenColor: string;
  readonly themeAppearance: "light" | "dark";
  readonly rowSizing: WorkRowSizing;
  readonly contentWidth: number;
  readonly markdownContentWidth: number;
  readonly renderViewedImage: (path: string) => ReactNode;
  readonly onWillToggleRow: (anchorRowKey: string) => void;
  readonly onOpenAgentSession: (agent: AgentItem) => void;
  readonly onOpenAgentTranscript: (tool: ToolItem, title: string) => void;
  readonly agentHostName: (agent: AgentItem) => string | null;
  readonly renderTurnFoldAccessory?: (row: TurnFoldRow) => ReactNode;
}
