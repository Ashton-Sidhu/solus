import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { useContinueBlock } from "./session-continuation";
import { continueBlockText } from "./continue-block-text";

export function useContinueOnHostAction(hostId: string, sessionId: string, hidden: boolean): AppBarMenuItem | null {
  const gt = useGT();
  const navigation = useNavigation();
  const block = useContinueBlock(hostId, sessionId, !hidden);
  if (hidden) return null;
  return {
    id: "continue-on-host",
    title: gt("Continue on another host"),
    icon: "arrow.up.right",
    disabled: block !== null,
    subtitle: block === null ? undefined : continueBlockText(block, gt),
    onPress: () =>
      navigation.navigate("NewTaskEnvironment", { continueOn: { environmentId: hostId, threadId: sessionId } }),
  };
}
