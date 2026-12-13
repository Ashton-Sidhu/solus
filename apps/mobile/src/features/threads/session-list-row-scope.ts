import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import type { SidebarRowLayout } from "@solus-mobile/lib/client/threadRowLayout";
import { createContext, use, type ComponentProps } from "react";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import type { PendingDraftTask } from "../home/pending-draft-tasks";
import type { ThreadSwipeable } from "../home/thread-swipe-actions";
import type { SessionSearchMatch } from "../keyboard/session-search";
import type { SessionPullRequestMark } from "./session-pull-requests";

export interface SessionListRowScope {
  readonly pane: "screen" | "sidebar";
  readonly rowLayout: SidebarRowLayout;
  readonly selectedKey: string | null;
  readonly selectedPendingKey: string | null;
  readonly fullSwipeWidth: number | undefined;
  readonly isWorkingShelfEnabled: boolean;
  readonly searchQuery: string;
  readonly searchMatches: ReadonlyMap<string, SessionSearchMatch>;
  readonly contentOnlyKeys: ReadonlySet<string>;
  readonly onSettleSession: (row: SessionRow) => Promise<boolean>;
  readonly onSelectSession: (row: SessionRow) => void;
  readonly onNewSessionOnBranch: (row: SessionRow) => void;
  readonly onOpenPullRequests: (row: SessionRow, mark: SessionPullRequestMark) => void;
  readonly onSelectPendingTask: (pendingTask: PendingDraftTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingDraftTask) => void;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  readonly simultaneousSwipeGesture?: ComponentProps<typeof ThreadSwipeable>["simultaneousWith"];
}

export const SessionListRowScopeContext = createContext<SessionListRowScope | null>(null);

export function useSessionListRowScope(): SessionListRowScope {
  const scope = use(SessionListRowScopeContext);
  if (!scope) throw new Error("A session list row needs a SessionListRowScopeContext.");
  return scope;
}
