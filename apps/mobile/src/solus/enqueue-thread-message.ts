import type { ConversationController } from "@solus-mobile/features/conversation/conversation-controller";
import type { QueuedThreadMessage } from "../state/thread-outbox-model";
import { queuedComposer } from "./queued-composer";
import { sessionPromptText } from "./review-prompt";

type HostComposerMessage = Pick<
  QueuedThreadMessage,
  "messageId" | "commandId" | "createdAt" | "text" | "context" | "dispatchMode"
>;

export function enqueueHostThreadMessage(
  controller: Pick<ConversationController, "submit">,
  message: HostComposerMessage,
  reportDeliveryError: (error: unknown) => void,
  onAccepted?: () => void,
): Promise<void> | null {
  const { messageId, commandId, createdAt, context, dispatchMode } = message;
  const prompt = sessionPromptText(message.text, context);
  let submission: ReturnType<ConversationController["submit"]>;
  try {
    submission = controller.submit(prompt, {
      clientPromptId: messageId,
      ...(onAccepted && { onAccepted }),
      ...(context && { queueComposer: queuedComposer(message.text, context) }),
      pendingMessage: !context && !prompt.trimStart().startsWith("/")
        ? { messageId, commandId, createdAt }
        : undefined,
      delivery: dispatchMode === "steer" ? "steer" : dispatchMode === "queue" || dispatchMode === "restart" ? "queue" : undefined,
    });
  } catch (error) {
    reportDeliveryError(error);
    return null;
  }
  if (submission.messageId === null) {
    void submission.delivered.catch(reportDeliveryError);
    return null;
  }
  void submission.delivered.catch(async (error) => {
    if (await submission.saved.catch(() => false)) reportDeliveryError(error);
  });
  return submission.saved.then((saved) => {
    if (!saved) throw new Error("Check the attachments and try again.");
  });
}
