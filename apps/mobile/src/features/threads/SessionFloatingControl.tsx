import { useNavigation } from "@react-navigation/native";
import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { selectGoal, selectIsBusy, selectQueueLength } from "@solus-mobile/features/conversation/meta-answers";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { msg, useGT, useMessages } from "gt-react-native";
import { memo, useLayoutEffect, useState } from "react";
import { Keyboard } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import * as Dialog from "../../components/ui/Dialog";
import { m, type MessageResolver } from "../../i18n/messages";
import { solus } from "../../runtime";
import { threadDevicePreviews } from "../devices/threadDevicePreviews";
import { FloatingWorkingControl } from "./floating-working-control";
import {
  connectionFloatingStatus,
  goalCanResume,
  goalFloatingTitle,
  type FloatingStatusAction,
  type FloatingWorkingStatus,
} from "./floating-working-status";
import { useOpenThreadInspector } from "./thread-inspector-navigation";
import type { ThreadContentPresentation } from "./threadContentPresentation";
import { useHasSessionAgents } from "./ThreadAgentsSheet";
import { useSessionResult } from "./use-session-result";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { useChildSessionRequests, type ChildSessionRequest } from "./session-requests";
import { useHostConnectionView, useSessionSettled } from "./session-screen-answers";

function childRequestsTitle(children: readonly ChildSessionRequest[], resolve: MessageResolver): string {
  const approvals = children.filter((child) => child.hasPermission).length;
  const need = approvals === 0 ? "input" : approvals === children.length ? "approval" : "you";
  if (children.length === 1)
    return resolve(
      msg(
        "{need, select, input {Subagent needs input} approval {Subagent needs approval} other {Subagent needs you}}",
        { need },
      ),
    );
  return resolve(
    msg(
      "{need, select, input {{count} subagents need input} approval {{count} subagents need approval} other {{count} subagents need you}}",
      { need, count: String(children.length) },
    ),
  );
}

export const SessionFloatingControl = memo(function SessionFloatingControl(props: {
  readonly store: ConversationStore;
  readonly hostId: string;
  readonly sessionId: string;
  readonly isDraft: boolean;
  readonly contentPresentationKind: ThreadContentPresentation["kind"];
  readonly requestShown: boolean;
  readonly colorScheme: "light" | "dark";
  readonly lift: SharedValue<number>;
  readonly canReadResult: boolean;
  readonly showScrollToEnd: boolean;
  readonly onScrollToEnd: () => void;
  readonly browserTabCount: number;
  readonly onOpenBrowser: () => void;
  readonly onShownChange: (shown: boolean) => void;
}) {
  const { store, hostId, sessionId } = props;
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const openLinkedThread = useOpenLinkedThread();
  const openInspector = useOpenThreadInspector();
  const connection = useHostConnectionView(hostId);
  const settled = useSessionSettled(hostId, sessionId);
  const busy = useConversationMeta(store, selectIsBusy);
  const goal = useConversationMeta(store, selectGoal);
  const queuedCount = useConversationMeta(store, selectQueueLength);
  const childRequests = useChildSessionRequests(hostId, sessionId);
  const hasAgents = useHasSessionAgents(props.isDraft ? null : store);
  const deviceCount = useListened(solus.devices.changes, () =>
    threadDevicePreviews(solus.devices.stateOf(hostId), sessionId).length,
  );
  const [pending, setPending] = useState(false);
  const canOperate = store.controller.mayDrive;
  const ready = props.contentPresentationKind === "ready";
  const canRead = ready && !props.isDraft && !props.requestShown && connection.phase === "connected" && props.canReadResult;
  const atEnd = props.showScrollToEnd ? false : canRead || null;
  const result = useSessionResult(hostId, sessionId, atEnd);

  const run = async (title: string, action: () => Promise<unknown>) => {
    if (pending || !canOperate) return;
    setPending(true);
    const result = await settle(action);
    setPending(false);
    if (!result.ok) Dialog.alert(title, errorDisplayMessage(result.error, m) ?? gt("Try again."));
  };

  const status = ((): FloatingWorkingStatus | null => {
    const connectionStatus = connectionFloatingStatus(
      { connectionState: connection.phase, onReconnect: () => solus.connections.retry(hostId) },
      messages,
    );
    if (connectionStatus !== null && !props.isDraft && props.contentPresentationKind !== "away-host")
      return connectionStatus;
    if (props.requestShown) return null;
    const child = childRequests[0];
    if (child && ready)
      return {
        kind: "child-input",
        label: childRequestsTitle(childRequests, messages),
        accessibilityLabel: child.hasPermission
          ? gt("Open approval from {title}", { title: child.title })
          : gt("Open question from {title}", { title: child.title }),
        onPress: () => {
          Keyboard.dismiss();
          openLinkedThread({ environmentId: child.hostId, threadId: child.sessionId });
        },
      };
    if (settled && ready) {
      const actionLabel = gt("Reopen", { $context: "verb, thread action" });
      return {
        kind: "settled",
        label: gt("Completed", { $context: "thread state" }),
        action: {
          label: pending ? gt("Reopening…") : actionLabel,
          accessibilityLabel: actionLabel,
          disabled: !canOperate || pending,
          onPress: () =>
            void run(gt("Could not update thread"), () =>
              solus.threadList.setSettled(hostId, sessionId, false),
            ),
        },
      };
    }
    if (canRead && result?.unread === "failed" && result.turnId) {
      const turnId = result.turnId;
      return {
        kind: "result",
        label: gt("Dismiss error"),
        onPress: () => {
          void solus.threadList.reportReadAction(hostId, sessionId, { kind: "dismiss", turnId }).catch(() =>
            Dialog.alert(gt("Could not dismiss error"), gt("Try again.")),
          );
        },
      };
    }
    const objective = goal?.objective.trim();
    if (goal && objective && ready) {
      const title = goalFloatingTitle(goal, messages);
      const goalAction = (label: string, accessibilityLabel: string, command: string): FloatingStatusAction => ({
        label,
        accessibilityLabel,
        disabled: !canOperate || pending,
        onPress: () =>
          void run(gt("Could not update goal"), () => store.controller.submit(command).delivered),
      });
      return {
        kind: "goal",
        label: title,
        accessibilityLabel: `${title}: ${objective}`,
        actions: [
          ...(goalCanResume(goal) && !busy ? [goalAction(gt("Resume"), gt("Resume goal"), "/goal resume")] : []),
          goalAction(gt("Clear"), gt("Clear goal"), "/goal clear"),
        ],
      };
    }
    return null;
  })();

  const shown =
    status !== null || queuedCount > 0 || hasAgents || deviceCount > 0 || props.browserTabCount > 0;
  const { onShownChange } = props;
  useLayoutEffect(() => onShownChange(shown), [shown, onShownChange]);

  const openDevicePreview = () => {
    Keyboard.dismiss();
    if (
      openInspector(
        { environmentId: hostId, threadId: sessionId },
        { type: "device", environmentId: hostId, threadId: sessionId },
      )
    )
      return;
    navigation.navigate("ThreadDevicePreview", { environmentId: hostId, threadId: sessionId });
  };

  return (
    <FloatingWorkingControl
      colorScheme={props.colorScheme}
      status={status}
      lift={props.lift}
      devicePreview={deviceCount > 0 ? { count: deviceCount, onPress: openDevicePreview } : null}
      browserPreview={
        props.browserTabCount > 0 ? { count: props.browserTabCount, onPress: props.onOpenBrowser } : null
      }
      showScrollToEnd={props.showScrollToEnd}
      onScrollToEnd={props.onScrollToEnd}
      hasAgents={hasAgents}
      onOpenAgents={() => {
        Keyboard.dismiss();
        navigation.navigate("ThreadAgents", { environmentId: hostId, threadId: sessionId });
      }}
      queuedCount={queuedCount}
      onOpenQueue={() => {
        Keyboard.dismiss();
        navigation.navigate("ThreadQueue", { environmentId: hostId, threadId: sessionId });
      }}
    />
  );
});
