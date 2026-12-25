import {
  hiddenNavigationTabsPreference,
  navigationTabOrderPreference,
  sharedSlotTabPreference,
  type SharedSlotTab,
} from "@solus-mobile/features/preferences/device-preference-fields";
import { Listeners } from "@solus-mobile/lib/listeners";
import {
  createContext,
  use,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
} from "react";

import { NativeWorkspaceTabActivityContext } from "../../../native/v5-workspace-context";
import { solus } from "../../../runtime";
import {
  isSharedSlotTab,
  effectiveHiddenNavigationTabs,
  resolveSelectedNavigationTab,
} from "./navigation-tab-order";
import {
  initialWorkspaceTabsState,
  resolveWorkspaceTabOrder,
  workspaceTabsReducer,
  type WorkspaceSearchTab,
  type WorkspaceTab,
  type WorkspaceTabsAction,
  type WorkspaceTabsState,
} from "./workspace-tabs-state";

export const WorkspaceTabsContext = createContext<{
  readonly selectedTab: WorkspaceTab;
  readonly model: WorkspaceTabsModel;
  readonly dispatch: Dispatch<WorkspaceTabsAction>;
  readonly isTabActive: (tab: WorkspaceTab) => boolean;
  readonly bottomClearance: number;
  readonly settingsOpen: boolean;
  readonly getScrollOffset: (tab: WorkspaceSearchTab) => number;
  readonly recordScrollOffset: (tab: WorkspaceSearchTab, offset: number) => void;
  readonly cancelSearch: (tab: WorkspaceSearchTab) => void;
} | null>(null);

export function useWorkspaceTabControls() {
  return use(WorkspaceTabsContext);
}

const subscribeToNothing = () => () => {};

export function useWorkspaceSearchMode(tab: WorkspaceSearchTab | undefined) {
  const model = useWorkspaceTabControls()?.model;
  const read = () => (tab && model ? model.resolved().tabs[tab].searchMode : undefined);
  return useSyncExternalStore(tab && model ? model.changes.subscribe : subscribeToNothing, read, read);
}

export function useWorkspaceTabs() {
  const controls = useWorkspaceTabControls();
  const model = controls?.model;
  const read = () => model?.resolved();
  const active = use(NativeWorkspaceTabActivityContext)?.active !== false;
  const state = useSyncExternalStore(
    active && model ? model.changes.subscribe : subscribeToNothing,
    read,
    read,
  );
  if (!controls || !state) return null;
  // Retained native slots keep their own selection while sharing the search model.
  return { ...controls, state: { ...state, selectedTab: controls.selectedTab } };
}

const TAB_PREFERENCES = [
  navigationTabOrderPreference,
  hiddenNavigationTabsPreference,
  sharedSlotTabPreference,
] as const;

class WorkspaceTabsModel {
  readonly changes = new Listeners();
  private stored: WorkspaceTabsState;
  private shown: {
    readonly stored: WorkspaceTabsState;
    readonly order: readonly string[] | undefined;
    readonly hidden: readonly string[] | undefined;
    readonly sharedSlotTab: SharedSlotTab | undefined;
    readonly value: WorkspaceTabsState;
  } | null = null;
  private readonly scrollOffsets: Record<WorkspaceSearchTab, number> = {
    threads: 0,
    pullRequests: 0,
    issues: 0,
    usage: 0,
    settings: 0,
  };

  constructor(selectedTab?: WorkspaceTab) {
    this.stored = initialWorkspaceTabsState(selectedTab);
  }

  resolved = (): WorkspaceTabsState => {
    const order = solus.devicePreferences.get(navigationTabOrderPreference);
    const hidden = solus.devicePreferences.get(hiddenNavigationTabsPreference);
    const sharedSlotTab = solus.devicePreferences.get(sharedSlotTabPreference);
    const shown = this.shown;
    if (
      shown?.stored === this.stored &&
      shown.order === order &&
      shown.hidden === hidden &&
      shown.sharedSlotTab === sharedSlotTab
    )
      return shown.value;
    const effectiveHidden = effectiveHiddenNavigationTabs(hidden, this.stored.selectedTab, sharedSlotTab);
    const selected = resolveSelectedNavigationTab(
      resolveWorkspaceTabOrder(order),
      effectiveHidden,
      this.stored.selectedTab,
    );
    const value =
      selected && selected !== this.stored.selectedTab
        ? workspaceTabsReducer(this.stored, { type: "select", tab: selected })
        : this.stored;
    this.shown = { stored: this.stored, order, hidden, sharedSlotTab, value };
    return value;
  };

  subscribe = (listener: () => void) => {
    const stops = [
      this.changes.subscribe(listener),
      ...TAB_PREFERENCES.map((field) => solus.devicePreferences.subscribe(field.key, listener)),
    ];
    return () => stops.forEach((stop) => stop());
  };

  dispatch(action: WorkspaceTabsAction): void {
    this.stored = workspaceTabsReducer(this.resolved(), action);
    this.changes.notify();
    if (action.type === "select" && isSharedSlotTab(action.tab))
      solus.devicePreferences.set(sharedSlotTabPreference, action.tab);
  }

  getScrollOffset = (tab: WorkspaceSearchTab) => this.scrollOffsets[tab];
  recordScrollOffset = (tab: WorkspaceSearchTab, offset: number) => {
    this.scrollOffsets[tab] = offset;
  };
}

export function WorkspaceTabsProvider(props: {
  readonly children: ReactNode;
  readonly settingsOpen?: boolean;
  readonly initialTab?: WorkspaceTab;
}) {
  const [model] = useState(() => new WorkspaceTabsModel(props.initialTab));
  const selection = () => model.resolved().selectedTab;
  const selectedTab = useSyncExternalStore(model.subscribe, selection, selection);
  const dispatch = (action: WorkspaceTabsAction) => model.dispatch(action);
  const context = {
    selectedTab,
    model,
    dispatch,
    isTabActive: (tab: WorkspaceTab) => model.resolved().selectedTab === tab,
    bottomClearance: 0,
    settingsOpen: props.settingsOpen ?? false,
    getScrollOffset: model.getScrollOffset,
    recordScrollOffset: model.recordScrollOffset,
    cancelSearch: (tab: WorkspaceSearchTab) => {
      model.recordScrollOffset(tab, model.resolved().tabs[tab].searchEntryOffset);
      dispatch({ type: "cancel", tab });
    },
  };
  return <WorkspaceTabsContext value={context}>{props.children}</WorkspaceTabsContext>;
}
