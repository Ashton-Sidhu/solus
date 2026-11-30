import type { ContinueBlock } from "@solus-mobile/features/conversation/lib/session-continuation";
import type { useGT } from "gt-react-native";

/** Why the session cannot continue on another host now, in words. */
export function continueBlockText(block: ContinueBlock, gt: ReturnType<typeof useGT>): string {
  switch (block) {
    case "under-way":
      return gt("This session is already continuing on another host.");
    case "no-drive":
      return gt("Only someone who can send prompts in this session can continue it on another host.");
    case "unsent":
      return gt("A message is still waiting to send from this device. Send or discard it first.");
  }
}
