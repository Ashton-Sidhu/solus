import { hostNoticeKind } from "@solus/client-core/host-notice";
import type { ForwardedMessage } from "@solus/contracts/user";
import type { PromptSender, QueuedPromptSnapshot } from "@solus/contracts/types";
import {
  queuedMessageAttachments,
  type MessageAttachment,
} from "@solus-mobile/features/conversation/lib/message-attachments";
import {
  savedTurnItems,
  type TranscriptItem,
} from "@solus-mobile/features/conversation/lib/transcript-model";
import { isAttachmentOnlyBootstrapPrompt } from "@solus-mobile/lib/shared/composerContextReferences";

export type PromptItem = Extract<TranscriptItem, { kind: "user" }>;

export type PromptAttribution =
  | { readonly kind: "own" }
  | { readonly kind: "suggested"; readonly name: string }
  | { readonly kind: "host" }
  | { readonly kind: "agent"; readonly hostId?: string; readonly sessionId: string | null; readonly title: string | null; readonly forwarded?: ForwardedMessage }
  | {
      readonly kind: "automation";
      readonly automationId: string | null;
      readonly name: string | null;
    }
  | { readonly kind: "service"; readonly name: string; readonly sponsor: string | null };

export function queuedPromptAttribution({
  suggestedBy,
  sender,
}: Pick<QueuedPromptSnapshot, "suggestedBy" | "sender">): Exclude<PromptAttribution, { kind: "automation" }> {
  if (suggestedBy) return { kind: "suggested", name: suggestedBy.displayName };
  return sender?.kind === "service" ? serviceAttribution(sender) : { kind: "own" };
}

export function promptAttribution(item: PromptItem): PromptAttribution {
  if (item.suggestedBy) return { kind: "suggested", name: item.suggestedBy.displayName };
  const { sender } = item;
  if (sender?.kind === "automation") {
    return { kind: "automation", automationId: sender.automationId, name: sender.name ?? null };
  }
  if (sender?.kind === "service") return serviceAttribution(sender);
  if (sender) return { kind: "agent", sessionId: sender.sessionId, hostId: sender.hostId, title: sender.title ?? null, forwarded: sender.forwarded };
  const saved = savedTurnItems.get(item);
  if (saved?.type === "user_message" && saved.createdBy === "agent") {
    if (saved.scheduledTaskId) {
      return { kind: "automation", automationId: saved.scheduledTaskId, name: null };
    }
    if (saved.creationSource === "server") return { kind: "host" };
    return { kind: "agent", sessionId: saved.senderThreadId ?? null, title: null };
  }
  return hostNoticeKind({ content: item.text, via: item.via }) ? { kind: "host" } : { kind: "own" };
}

export function promptText(text: string, attribution: PromptAttribution): string {
  return attribution.kind !== "suggested" && isAttachmentOnlyBootstrapPrompt(text) ? "" : text;
}

function serviceAttribution(
  sender: Extract<PromptSender, { kind: "service" }>,
): Extract<PromptAttribution, { kind: "service" }> {
  return { kind: "service", name: sender.name, sponsor: sender.for?.displayName ?? null };
}

export function promptSummaryLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .find((line) => line.trim().length > 0)
      ?.trim() ?? ""
  );
}

export function queuedPromptAttachments(entry: QueuedPromptSnapshot): MessageAttachment[] {
  const { attachments } = entry;
  if (!attachments) {
    return queuedMessageAttachments({
      ...(entry.images && { imageAttachments: entry.images }),
      ...(entry.imageRefs && { imageAttachmentRefs: entry.imageRefs }),
    });
  }
  return queuedMessageAttachments({
    imageAttachments: attachments.flatMap((attachment) =>
      attachment.type === "image" && attachment.dataUrl
        ? [{ mimeType: attachment.mimeType ?? "image/png", dataUrl: attachment.dataUrl }]
        : [],
    ),
    imageAttachmentRefs: attachments.flatMap((attachment) =>
      attachment.type === "image" && !attachment.dataUrl && attachment.hostPath
        ? [
            {
              hostPath: attachment.hostPath,
              name: attachment.name,
              mimeType: attachment.mimeType ?? "image/png",
            },
          ]
        : [],
    ),
    queueAttachments: attachments,
  });
}
