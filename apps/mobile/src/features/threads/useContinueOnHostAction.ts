import { useNavigation } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import type { AppBarAction } from "../../components/ui/AppBar.types";
import { useContinueBlock } from "../../solus/session-continuation";
import { continueBlockText } from "./continue-block-text";

/**
 * The thread header's "Continue on another host" action. It is disabled, with
 * the reason as its subtitle, while a continuation is under way, while a
 * message waits on this device, or for a person who may not prompt. Mid-turn it
 * stays enabled: the continuation waits for the turn to end.
 */
export function useContinueOnHostAction(hostId: string, sessionId: string, hidden: boolean): AppBarAction | null {
  const gt = useGT();
  const navigation = useNavigation();
  const block = useContinueBlock(hostId, sessionId, !hidden);
  if (hidden) return null;
  const action: AppBarAction = {
    accessibilityLabel: gt("Continue on another host"),
    icon: "arrow.up.right",
    disabled: block !== null,
    overflowOnly: true,
    onPress: () =>
      navigation.navigate("ContinueOnHost", {
        environmentId: EnvironmentId.make(hostId),
        threadId: ThreadId.make(sessionId),
      }),
  };
  if (block === null) return action;
  return { ...action, subtitle: continueBlockText(block, gt) };
}
