import { WorkspaceExtraTab } from "./WorkspaceExtraTab";
import { WorkspaceNoTabs } from "./WorkspaceNoTabs";
import { isSharedSlotTab } from "./navigation-tab-order";
import { SharedSlotTitle } from "./SharedSlotTitle";
import { WORKSPACE_TAB_LABELS, useEnabledNavigationTabs } from "./navigation-tabs";
import { WorkspaceSettingsList } from "../../settings/SettingsRouteScreen";
import { WorkspaceSectionToolbar } from "./WorkspaceSectionToolbar";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { use, useSyncExternalStore } from "react";
import { View, useWindowDimensions } from "react-native";
import { KeyboardController, KeyboardEvents } from "react-native-keyboard-controller";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { CompactBrandTitle } from "../../../components/CompactBrandTitle";
import { HeaderItemsWidthContext } from "../../../native/header-items-width";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../../../native/v5-workspace-context";
import { isDuoDevice } from "../../../lib/device-type";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";
import {
  useDeviceType,
  useNativeColumnLayoutMetrics,
  useNativeLayoutMetrics,
} from "../../../native/native-layout-metrics";
import { HomeRouteScreen } from "../../home/HomeRouteScreen";
import { WorkspaceConnectionTitle } from "../../home/WorkspaceConnectionTitle";
import { useAdaptiveWorkspaceLayout } from "../AdaptiveWorkspaceLayout";
import { PullRequestsScreen } from "../../pull-requests/PullRequestsScreen";
import { IssuesScreen } from "../../issues/IssuesScreen";
import {
  WorkspaceTabsContext,
  WorkspaceTabsProvider,
  useWorkspaceSearchMode,
  useWorkspaceTabControls,
} from "./WorkspaceTabsContext";
import { WorkspaceToolbar } from "./WorkspaceToolbar";
import { WORKSPACE_DOCK, workspaceDockBottomClearance } from "./workspace-tabs-state";
import { WorkspaceTabDock } from "./WorkspaceTabDock";
import {
  useCompactWorkspaceTabs,
  useSidebarWorkspaceTabs,
  useSystemWorkspaceTabBar,
} from "./useSystemWorkspaceTabBar";
import { openSettings } from "../../settings/settings-navigation";

const TAB_TITLES = WORKSPACE_TAB_LABELS;
const KEYBOARD_STATE_EVENTS = ["keyboardWillShow", "keyboardDidShow", "keyboardDidHide"] as const;
function subscribeKeyboardState(onChange: () => void) {
  const subscriptions = KEYBOARD_STATE_EVENTS.map((event) =>
    KeyboardEvents.addListener(event, onChange),
  );
  return () => {
    for (const subscription of subscriptions) subscription.remove();
  };
}
function subscribeNoKeyboardState() {
  return () => {};
}

function WorkspaceRootTitle(props: {
  readonly columnWidth: number;
  readonly onOpenEnvironments: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { selectedTab, settingsOpen } = useWorkspaceTabControls()!;
  const maxWidth = Math.max(0, props.columnWidth - (use(HeaderItemsWidthContext) ?? 160));
  const enabled = useEnabledNavigationTabs();
  const tabTitle = settingsOpen
    ? gt("Settings")
    : enabled.length
      ? m(TAB_TITLES[selectedTab])
      : gt("Navigation", { $context: "screen title when every navigation tab is hidden" });
  return (
    <View style={{ width: maxWidth, minHeight: 32, justifyContent: "center" }}>
      <WorkspaceConnectionTitle
        brand={
          !settingsOpen && isSharedSlotTab(selectedTab) ? (
            <SharedSlotTitle tab={selectedTab} />
          ) : (
            <CompactBrandTitle
              accessibilityLabel={gt("{product}, {title}", { product: "Solus", title: tabTitle })}
              fit
            />
          )
        }
        maxWidth={maxWidth}
        onPress={props.onOpenEnvironments}
      />
    </View>
  );
}

function WorkspaceRootContent() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { width: windowWidth } = useWindowDimensions();
  const { layout, startNewTask } = useAdaptiveWorkspaceLayout();
  const primaryColumn = use(NativePrimaryColumnContext);
  const columnMetrics = useNativeColumnLayoutMetrics();
  const nativeMetrics = useNativeLayoutMetrics();
  const deviceType = useDeviceType();
  const systemTabBar = useSystemWorkspaceTabBar();
  const compactTabs = useCompactWorkspaceTabs();
  const enabled = useEnabledNavigationTabs();
  const sidebarTabs = useSidebarWorkspaceTabs();
  const sidebarPicker = sidebarTabs === "picker" || (deviceType === "pad" && layout.usesSplitView);
  const sidebarNavigation =
    primaryColumn !== null &&
    (layout.usesSplitView ||
      deviceType === "pad" ||
      (nativeMetrics !== null && nativeMetrics.verticalBarEdge !== "none"));
  const width = columnMetrics?.width ?? windowWidth;
  const insets = useSafeAreaInsets();
  const activity = use(NativeWorkspaceTabActivityContext);
  const columnPresented = activity?.active !== false && primaryColumn?.presented !== false;
  const keyboardHeight = useSyncExternalStore(
    columnPresented ? subscribeKeyboardState : subscribeNoKeyboardState,
    () => (columnPresented ? KeyboardController.state().height : 0),
  );
  const workspace = useWorkspaceTabControls()!;
  const { selectedTab } = workspace;
  const settingsOpen = workspace.settingsOpen;
  const headerOnly = activity?.headerOnly === true;
  const renderHeaderTitle = () => (
    <WorkspaceRootTitle
      columnWidth={width}
      onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
    />
  );
  const searchMode = useWorkspaceSearchMode(
    deviceType === "pad" || headerOnly ? undefined : settingsOpen ? "settings" : selectedTab,
  );
  const bottomClearance =
    layout.variant === "medium" && selectedTab === "usage"
      ? workspaceDockBottomClearance({ bottomInset: insets.bottom, keyboardHeight })
      : isDuoDevice(deviceType)
        ?
          Math.max(insets.bottom + (sidebarPicker ? 64 : 0), keyboardHeight) + 16
        : compactTabs || deviceType === "pad"
          ? workspaceDockBottomClearance({ bottomInset: insets.bottom, keyboardHeight })
          : Math.max(insets.bottom, keyboardHeight) +
            (systemTabBar || sidebarTabs || searchMode !== "resting"
              ? sidebarPicker
                ? 80
                : 16
              : WORKSPACE_DOCK.height + WORKSPACE_DOCK.bottomGap + 16);
  const context = { ...workspace, bottomClearance };

  return (
    <WorkspaceTabsContext value={context}>
      <View className={sidebarPicker ? "flex-1 bg-drawer" : "flex-1 bg-screen"}>
        <NativeStackScreenOptions
          optionsVersion={[
            settingsOpen,
            selectedTab,
            width,
            sidebarNavigation,
            enabled.length,
          ]}
          options={{
            title: settingsOpen
              ? gt("Settings")
              : enabled.length
                ? m(TAB_TITLES[selectedTab])
                : gt("Navigation", {
                    $context: "screen title when every navigation tab is hidden",
                  }),
            headerShown: true,
            headerTransparent: NATIVE_LIQUID_GLASS_SUPPORTED,
            headerStyle: NATIVE_LIQUID_GLASS_SUPPORTED
              ? { backgroundColor: "transparent" }
              : undefined,
            contentStyle: undefined,
            ...(enabled.length === 0
              ? { headerSearchBarOptions: undefined, unstable_headerRightItems: () => [] }
              : {}),
            unstable_headerLeftItems: () => [],
            headerTitle:
              sidebarNavigation || (!settingsOpen && selectedTab !== "usage")
                ? renderHeaderTitle
                : undefined,
          }}
        />
        <SafeAreaInsetsContext value={compactTabs ? { ...insets, bottom: 0 } : insets}>
          { }
          {headerOnly && (settingsOpen || selectedTab !== "usage") ? null : settingsOpen ? (
            <WorkspaceSettingsList />
          ) : enabled.length === 0 ? (
            <WorkspaceNoTabs />
          ) : selectedTab === "threads" ? (
            <HomeRouteScreen />
          ) : selectedTab === "pullRequests" ? (
            <PullRequestsScreen />
          ) : selectedTab === "issues" ? (
            <IssuesScreen />
          ) : (
            <WorkspaceExtraTab tab="usage" />
          )}
        </SafeAreaInsetsContext>
        {deviceType !== "pad" && deviceType !== "phone" && sidebarPicker ? (
          <WorkspaceTabDock placement="column" />
        ) : null}
        {enabled.length === 0 && !settingsOpen ? null : settingsOpen ||
          selectedTab !== "usage" ? (
          <WorkspaceToolbar sidebar={sidebarNavigation} onNewTask={startNewTask} />
        ) : (
          <WorkspaceSectionToolbar onNewTask={startNewTask} showCompose={false} />
        )}
      </View>
    </WorkspaceTabsContext>
  );
}

export function WorkspaceRootScreen() {
  const workspace = useWorkspaceTabControls();
  return workspace ? (
    <WorkspaceRootContent />
  ) : (
    <WorkspaceTabsProvider>
      <WorkspaceRootContent />
    </WorkspaceTabsProvider>
  );
}
