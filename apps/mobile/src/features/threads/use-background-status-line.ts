import { useNavigation } from "@react-navigation/native";
import { watchedPullRequests } from "@solus/client-core/background-work";
import { useSessionRow } from "@solus-mobile/app/use-session-list";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Keyboard } from "react-native";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { solus } from "../../runtime";
import { useBackgroundWorkIsServers } from "../running-servers/use-background-work-is-servers";
import type { ThreadStatusLineModel } from "./thread-context-divider";
import { useSessionBackgroundWork } from "./ThreadBackgroundWorkSheet";

const NO_LINES: readonly ThreadStatusLineModel[] = [];
const NO_TASKS: readonly never[] = [];

export function useBackgroundStatusLines(
  store: ConversationStore,
  hostId: string,
  sessionId: string,
  isReady: boolean,
): readonly ThreadStatusLineModel[] {
  const gt = useGT();
  const navigation = useNavigation();
  const work = useSessionBackgroundWork(store);
  const links = useSessionRow(solus.sessionList, threadKey(hostId, sessionId))?.pullRequests;
  const watched = useMemo(() => (links ? watchedPullRequests(links) : []), [links]);
  const ordinary = useMemo(() => work?.items.filter((task) => !task.needsUserAction) ?? NO_TASKS, [work]);
  const isServers = useBackgroundWorkIsServers(hostId, sessionId, ordinary);
  const [stopping, setStopping] = useState(false);
  const canOperate = store.controller.mayDrive;
  return useMemo(() => {
    if ((work === null && watched.length === 0) || !isReady) return NO_LINES;
    const stop = async () => {
      if (stopping || !canOperate) return;
      setStopping(true);
      const result = await settle(() => store.controller.stopBackgroundWork());
      setStopping(false);
      if (!result.ok)
        Dialog.alert(gt("Could not update thread"), errorDisplayMessage(result.error, m) ?? gt("Try again."));
    };
    const onOpen = () => {
      Keyboard.dismiss();
      navigation.navigate("ThreadBackgroundWork", { environmentId: hostId, threadId: sessionId });
    };
    const action = {
      label: stopping ? gt("Stopping...") : gt("Stop", { $context: "verb, button" }),
      accessibilityLabel: gt("Stop background work"),
      disabled: !canOperate || stopping,
      onPress: () => void stop(),
    };
    const showOrdinary = work?.title != null && !isServers;
    const lines: ThreadStatusLineModel[] = [];
    for (const item of work?.items ?? NO_TASKS) {
      if (!item.needsUserAction) continue;
      lines.push({
        key: `action-${item.taskId}`,
        icon: "person.crop.circle.badge.exclamationmark",
        label: gt("Waiting on you · {label}", { label: item.label }),
        onOpen,
        action: !showOrdinary && !lines.length ? action : undefined,
      });
    }
    if (showOrdinary && work?.title) {
      lines.push({
        key: "background",
        icon: work.waiting ? "person.2" : "terminal",
        label: work.title,
        accessibilityLabel: [work.title, ...ordinary.map((item) => item.label)].join(", "),
        onOpen,
        action,
      });
    }
    const [first] = watched;
    if (first) {
      lines.push({
        key: "watching",
        icon: "eye",
        label: watched.length === 1
          ? gt("Watching pull request #{number}", { number: first.number })
          : gt("Watching {count} pull requests", { count: watched.length }),
        onOpen,
      });
    }
    return lines;
  }, [work, watched, ordinary, isReady, isServers, stopping, canOperate, store, hostId, sessionId, navigation, gt]);
}
