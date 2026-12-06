import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import type { AppBarAction } from "../../components/ui/AppBar.types";
import { useContinueBlock } from "../../solus/session-continuation";
import { continueBlockText } from "./continue-block-text";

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
      navigation.navigate("NewTaskEnvironment", { continueOn: { environmentId: hostId, threadId: sessionId } }),
  };
  if (block === null) return action;
  return { ...action, subtitle: continueBlockText(block, gt) };
}
