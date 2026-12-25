import { useState, type ReactNode } from "react";

export interface InspectorPane {
  readonly key: string;
  readonly render: () => ReactNode;
}

export interface InspectorContent {
  readonly panes: ReadonlyArray<InspectorPane>;
  readonly active: string;
  readonly resetKeys?: ReadonlyArray<unknown>;
}

export function useMountedInspectorPanes(content: InspectorContent | undefined) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const active = content?.active;
  if (active !== undefined && !opened.has(active)) {
    setOpened(new Set([...opened, active]));
  }

  return content?.panes.filter((pane) => opened.has(pane.key)) ?? [];
}
