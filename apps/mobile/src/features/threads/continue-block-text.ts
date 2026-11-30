import type { ContinueBlock } from "@solus-mobile/features/conversation/lib/session-continuation";
import type { useGT } from "gt-react-native";

/** Why the session cannot continue on another host now, in words. */
export function continueBlockText(block: ContinueBlock, gt: ReturnType<typeof useGT>): string {
  switch (block.kind) {
    case "pending":
      return gt("Continues on {host} after this turn", { host: block.host });
    case "continuing":
      return gt("Continuing on {host}…", { host: block.host });
    case "no-drive":
      return gt("Only someone who can send prompts in this session can continue it on another host.");
    case "unsent":
      return gt("A message is still waiting to send from this device. Send or discard it first.");
  }
}

/** The note under the hosts when the session works in a shared checkout: its other changed files stay on its host. Null when none stay. */
export function stayingChangedFilesText(count: number, gt: ReturnType<typeof useGT>): string | null {
  if (count <= 0) return null;
  return count === 1 ? gt("1 other changed file stays here.") : gt("{count} other changed files stay here.", { count });
}

