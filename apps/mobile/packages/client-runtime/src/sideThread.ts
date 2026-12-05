import type { OrchestrationV2AppThread, SideThreadOpenTarget } from "@t3tools/contracts";

export type SideThreadKind = "side-chat" | "subagent" | "provider-subagent" | "linked";

export function sideThreadKindOf(
  thread:
    | (Pick<OrchestrationV2AppThread, "lineage"> &
        Partial<Pick<OrchestrationV2AppThread, "creationSource">>)
    | null
    | undefined,
): Exclude<SideThreadKind, "linked"> | null {
  if (!thread) return null;
  if (thread.lineage.sideChat === true && thread.lineage.parentThreadId !== null) {
    return "side-chat";
  }
  if (thread.lineage.relationshipToParent !== "subagent") return null;
  return thread.creationSource === "provider" ? "provider-subagent" : "subagent";
}

export type SideThreadComposer =
  | "composer"
  | "read-only"
  | "read-only-connect";

export function sideThreadComposer(kind: SideThreadKind): SideThreadComposer {
  switch (kind) {
    case "linked":
      return "read-only-connect";
    case "provider-subagent":
      return "read-only";
    case "side-chat":
    case "subagent":
      return "composer";
  }
}

export type SideThreadOpenIntent = "primary" | "alternate" | SideThreadOpenTarget;

export function resolveSideThreadOpenTarget(input: {
  readonly preference: SideThreadOpenTarget;
  readonly intent: SideThreadOpenIntent;
  readonly panelAvailable: boolean;
}): SideThreadOpenTarget {
  if (!input.panelAvailable) return "main";
  switch (input.intent) {
    case "primary":
      return input.preference;
    case "alternate":
      return input.preference === "panel" ? "main" : "panel";
    default:
      return input.intent;
  }
}

export function sideThreadOpenIntentOf(
  event: {
    readonly metaKey: boolean;
    readonly ctrlKey: boolean;
    readonly button?: number;
  },
  mac: boolean,
): Extract<SideThreadOpenIntent, "primary" | "alternate"> {
  if (event.button === 1) return "alternate";
  return (mac ? event.metaKey : event.ctrlKey) ? "alternate" : "primary";
}

export function resolveMobileSideThreadPresentation(input: {
  readonly inspectorAvailable: boolean;
}): "inspector" | "full-screen" {
  return input.inspectorAvailable ? "inspector" : "full-screen";
}
