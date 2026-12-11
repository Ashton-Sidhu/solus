import { useAndroidFloatingTabs } from "../settings/appearance/AppearancePreferencesProvider";
import { use, useState } from "react";
import { useKeyboardState } from "react-native-keyboard-controller";
import { Platform, View } from "react-native";
import { useGT } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Toast } from "../../components/ui/Toast";
import {
  useDeviceType,
  useDuoBottomBarInset,
  useNativeLayoutMetrics,
  useNativeColumnLayoutMetrics,
} from "../../native/native-layout-metrics";
import { workspaceSearchBottomClearance } from "../layout/workspace/workspace-tabs-state";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { HostLoadPill } from "./HostLoadPill";
import { FabTopContext } from "./FabScrollContext";
import { useListened } from "@solus-mobile/app/app-context";
import type { UndoNotice } from "@solus-mobile/features/sessions/session-undo";
import { solus } from "../../runtime";

export function ThreadUndoNotice(props: { readonly visible: boolean }) {
  return props.visible ? <VisibleThreadUndoNotice /> : null;
}

type ShownUndoNotice = UndoNotice | null;
const readNotice = () => solus.sessionUndo.notice();

function VisibleThreadUndoNotice() {
  const notice = useListened(solus.sessionUndo.changes, readNotice);
  return notice === null ? (
    <PlacedThreadUndoNotice notice={null} keyboardHeight={0} />
  ) : (
    <KeyboardPlacedThreadUndoNotice notice={notice} />
  );
}

function KeyboardPlacedThreadUndoNotice(props: { readonly notice: ShownUndoNotice }) {
  const keyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  return <PlacedThreadUndoNotice notice={props.notice} keyboardHeight={keyboardHeight} />;
}

function PlacedThreadUndoNotice(props: {
  readonly notice: ShownUndoNotice;
  readonly keyboardHeight: number;
}) {
  const { notice, keyboardHeight } = props;
  const gt = useGT();
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const insets = useSafeAreaInsets();
  const columnMetrics = useNativeColumnLayoutMetrics();
  const rootMetrics = useNativeLayoutMetrics();
  const workspace = useWorkspaceTabs();
  const deviceType = useDeviceType();
  const fabTop = use(FabTopContext);
  const horizontalInsets =
    Platform.OS === "ios"
      ? deviceType === "phone"
        ? { left: 29, right: 23 }
        : { left: 20, right: 20 }
      : { left: 12, right: 12 };
  const workspacePadding =
    useDuoBottomBarInset() === undefined
      ? deviceType === "phone" && keyboardHeight === 0
        ? 32
        : 16
      : 8;
  const [instance, setInstance] = useState({ notice, key: 0 });
  if (instance.notice !== notice) setInstance({ notice, key: instance.key + 1 });
  const foldedResting =
    rootMetrics?.hasHinge &&
    rootMetrics.horizontalSizeClass === "compact" &&
    workspace?.state.tabs.threads.searchMode === "resting";
  const bottom =
    Platform.OS === "ios"
      ? foldedResting
        ?
          Math.max(
            rootMetrics.bottomBarInset ?? rootMetrics.safeArea.bottom + 8,
            keyboardHeight + 8,
          )
        : rootMetrics?.hasHinge && rootMetrics.verticalBarEdge !== "none"
          ?
            workspaceSearchBottomClearance({
              bottomInset: rootMetrics.safeArea.bottom,
              bottomBarInset: rootMetrics.bottomBarInset,
              keyboardHeight,
            }) -
            16 +
            8
          : Math.max(
              insets.bottom,
              columnMetrics?.safeArea.bottom ?? 0,
              (workspace?.bottomClearance ?? 0) - workspacePadding,
            ) + 8
      : floatingTabsEnabled && keyboardHeight === 0
        ? Math.max(insets.bottom + 12, workspace?.bottomClearance ?? 0)
        : Math.max(insets.bottom, fabTop ?? 0) + 12;
  return (
    <View
      key={instance.key}
      collapsable={false}
      className="absolute z-[100]"
      style={{ bottom, ...horizontalInsets }}
      pointerEvents="box-none"
    >
      {notice === null ? (
        <HostLoadPill />
      ) : (
        <Toast
          message={
            notice.action === "Settled"
              ? gt("Settled thread")
              : notice.action === "Snoozed"
                ? gt("Snoozed thread")
                : gt("Unpinned thread")
          }
          action={{
            label: gt("Undo"),
            onPress: () => {
              void notice.undo();
            },
          }}
          dismissMode="swipe"
          onDismiss={() => {
            if (solus.sessionUndo.notice() === notice) solus.sessionUndo.dismiss();
          }}
        />
      )}
    </View>
  );
}
