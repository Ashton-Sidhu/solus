import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import type { SidebarRowLayout } from "@solus-mobile/lib/client/threadRowLayout";
import { resolveSnoozePresets, type SnoozePreset } from "@solus-mobile/lib/client/state/threadSettled";
import { minuteTick } from "@solus-mobile/lib/clock";
import type { MenuAction } from "@react-native-menu/menu";
import { useGT, useMessages } from "gt-react-native";
import { createContext, createElement, use, useMemo, type ComponentProps, type PropsWithChildren } from "react";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { minuteTickToEpochMs } from "../../lib/clock";
import type { PendingDraftTask } from "../home/pending-draft-tasks";
import type { ThreadSwipeable } from "../home/thread-swipe-actions";
import type { SessionSearchMatch } from "../keyboard/session-search";
import type { SessionPullRequestMark } from "./session-pull-requests";

interface SnoozeMenu {
  readonly minute: string;
  readonly presets: readonly SnoozePreset[];
  readonly actions: MenuAction[];
}

export function useSnoozeMenuReader() {
  const gt = useGT();
  const m = useMessages();
  return useMemo(() => {
    let menu: SnoozeMenu | undefined;
    return () => {
      const minute = minuteTick.getSnapshot();
      if (menu?.minute === minute) return menu;
      const presets = resolveSnoozePresets(new Date(minuteTickToEpochMs(minute)), m);
      const actions = presets.map((preset): MenuAction => ({
        id: `snooze:${preset.id}`,
        title: preset.label,
        subtitle: preset.whenLabel,
      }));
      actions.push({ id: "snooze:custom", title: gt("Custom…", { $context: "custom snooze time" }) });
      menu = { minute, presets, actions };
      return menu;
    };
  }, [gt, m]);
}

export interface SessionListRowScope {
  readonly pane: "screen" | "sidebar";
  readonly rowLayout: SidebarRowLayout;
  readonly readSnoozeMenu: () => SnoozeMenu;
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

const SessionListRowScopeContext = createContext<SessionListRowScope | null>(null);
export const SessionListVisibleContext = createContext(true);

export function SessionListRowProvider({ visible, scope, children }: PropsWithChildren<{ visible: boolean; scope: SessionListRowScope }>) {
  return createElement(SessionListVisibleContext, { value: visible },
    createElement(SessionListRowScopeContext, { value: scope }, children));
}

export function useSessionListRowScope(): SessionListRowScope {
  const scope = use(SessionListRowScopeContext);
  if (!scope) throw new Error("A session list row needs a SessionListRowScopeContext.");
  return scope;
}
