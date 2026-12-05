import { createContext } from "react";

import type { InspectorContent } from "../features/layout/inspector-panes";
import type { NativeLayoutMetrics } from "../lib/reserved-regions";

export const NativeWorkspaceModeContext = createContext(false);
export interface WorkspaceSlotOptions {
  readonly byRoute: ReadonlyMap<string, object>;
  readonly set: (routeKey: string, options: object) => void;
}
export const WorkspaceSlotOptionsContext = createContext<WorkspaceSlotOptions | null>(null);

export function slotScreenOptions<Options extends object>(
  slot: WorkspaceSlotOptions | null,
  routeKey: string | undefined,
  options: Options,
): Options {
  const own = routeKey === undefined ? undefined : slot?.byRoute.get(routeKey);
  return own ? { ...options, ...own } : options;
}

export const NativeWorkspaceTabActivityContext = createContext<{
  readonly active: boolean;
  readonly isActive: () => boolean;
  readonly headerOnly?: boolean;
} | null>(null);
export const WorkspaceColumnMetricsContext = createContext<{
  readonly byColumn: ReadonlyMap<string, NativeLayoutMetrics>;
  readonly publish: (column: string, metrics: NativeLayoutMetrics) => void;
} | null>(null);
export const NativePrimaryColumnContext = createContext<{
  readonly presented: boolean;
  readonly selectedThreadKey: string | null;
  readonly selectedPullRequestKey: string | null;
  readonly selectedIssueKey: string | null;
} | null>(null);
export const NativeWorkspaceInspectorContext = createContext<{
  readonly content: InspectorContent | undefined;
  readonly visible: boolean;
}>({ content: undefined, visible: false });
