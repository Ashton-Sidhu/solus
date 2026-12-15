import { useIsFocused } from "@react-navigation/native";
import { useListened } from "@solus-mobile/app/app-context";
import { useSessionRow } from "@solus-mobile/app/use-session-list";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { useEffect } from "react";
import { useAppActive } from "../../lib/appState";
import { solus } from "../../runtime";
import { useCommandPaletteOpen } from "../keyboard/HardwareKeyboardCommandProvider";
import { useHostReadScope } from "./session-screen-answers";

export function useSessionResult(hostId: string, sessionId: string, atEnd: boolean | null) {
  const key = threadKey(hostId, sessionId);
  const row = useSessionRow(solus.sessionList, key);
  const view = useListened(solus.threadList.changes, () => solus.threadList.facts().views.get(key));
  const result = (row?.view ?? view)?.readState;
  const turnId = result?.unread === "finished" ? result.turnId : null;
  const scope = useHostReadScope(hostId);
  const active = useAppActive();
  const focused = useIsFocused();
  const paletteOpen = useCommandPaletteOpen();

  useEffect(() => {
    if (!turnId || !focused || !active || !atEnd || paletteOpen) return;
    void solus.threadList.reportReadAction(hostId, sessionId, { kind: "visible", turnId }).catch(() => {});
    return () => {
      void solus.threadList.reportReadAction(hostId, sessionId, { kind: "hidden", turnId }).catch(() => {});
    };
  }, [active, focused, atEnd, paletteOpen, hostId, sessionId, turnId, scope]);

  return result;
}
