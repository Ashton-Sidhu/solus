import { useNavigation } from "@react-navigation/native";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Keyboard } from "react-native";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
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
  const isServers = useBackgroundWorkIsServers(hostId, sessionId, work?.items ?? NO_TASKS);
  const [stopping, setStopping] = useState(false);
  const canOperate = store.controller.mayDrive;
  return useMemo(() => {
    if (work === null || !isReady || isServers) return NO_LINES;
    const stop = async () => {
      if (stopping || !canOperate) return;
      setStopping(true);
      const result = await settle(() => store.controller.stopBackgroundWork());
      setStopping(false);
      if (!result.ok)
        Dialog.alert(gt("Could not update thread"), errorDisplayMessage(result.error, m) ?? gt("Try again."));
    };
    return [{
      key: "background",
      icon: work.waiting ? "person.2" : "terminal",
      label: work.title,
      accessibilityLabel: `${work.title}: ${work.items.map((item) => item.label).join(", ")}`,
      onOpen: () => {
        Keyboard.dismiss();
        navigation.navigate("ThreadBackgroundWork", {
          environmentId: hostId,
          threadId: sessionId,
        });
      },
      action: {
        label: stopping ? gt("Stopping...") : gt("Stop", { $context: "verb, button" }),
        accessibilityLabel: gt("Stop background work"),
        disabled: !canOperate || stopping,
        onPress: () => void stop(),
      },
    }];
  }, [work, isReady, isServers, stopping, canOperate, store, hostId, sessionId, navigation, gt]);
}
