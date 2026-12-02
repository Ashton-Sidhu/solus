import { useRef } from "react";
import { useGT } from "gt-react-native";
import type { ConversationController } from "@solus-mobile/features/conversation/conversation-controller";
import * as Dialog from "../components/ui/Dialog";
import { watchShownPage } from "../features/threads/threadForkNavigation";
import { hostQueryScope } from "../state/host-query-scope";

type StopController = Pick<ConversationController, "hostId" | "mayDrive" | "stop" | "stopTarget"> & {
  readonly run: Pick<ConversationController["run"], "sessionId" | "title">;
};

export function useRequestTurnStop(controller: StopController, supportsTarget: boolean): () => void {
  const gt = useGT();
  const pending = useRef(false);
  const confirmedTurn = useRef<{ scope: string; sessionId: string; turnId: string } | null>(null);
  return () => {
    if (!controller.mayDrive || pending.current) return;
    if (!supportsTarget) {
      void controller.stop();
      return;
    }
    const { hostId, run: { sessionId } } = controller;
    const scope = hostQueryScope(hostId);
    const stillOnPage = watchShownPage();
    const isCurrent = () =>
      scope === hostQueryScope(hostId) && controller.run.sessionId === sessionId &&
      stillOnPage() && controller.mayDrive;
    const clear = () => { pending.current = false; };
    const stop = (turnId: string) => {
      clear();
      if (!isCurrent()) return;
      confirmedTurn.current = { scope, sessionId, turnId };
      void controller.stop(turnId);
    };
    pending.current = true;
    void controller.stopTarget().then((turnId) => {
      if (!turnId || !isCurrent()) {
        clear();
        return;
      }
      const previous = confirmedTurn.current;
      if (previous?.scope === scope && previous.sessionId === sessionId && previous.turnId === turnId) {
        stop(turnId);
        return;
      }
      Dialog.confirm({
        title: gt("Stop agent?"),
        message: gt("Stop {label}?", { label: controller.run.title ?? gt("Session") }),
        confirmText: gt("Stop", { $context: "verb, confirm button" }),
        destructive: true,
        onConfirm: () => stop(turnId),
        onCancel: clear,
      });
    }, (error: Error) => {
      clear();
      if (isCurrent()) Dialog.alert(gt("Stop failed"), error.message);
    });
  };
}
