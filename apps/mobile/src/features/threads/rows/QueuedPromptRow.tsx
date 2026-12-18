import { canEditQueuedPrompt } from "@solus/contracts/session-queue";
import type { QueuedPromptSnapshot } from "@solus/contracts/types";
import type {
  ConversationMeta,
  ConversationStore,
} from "@solus-mobile/features/conversation/conversation-store";
import type { QueuedPromptRow as QueuedPromptFeedRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { msg, useMessages } from "gt-react-native";
import { memo, useCallback, useMemo } from "react";
import { useFeedRowScope } from "./feed-row-scope";
import { isFreshMessage, type MessageRowEnvironment } from "./message-environment";
import {
  promptAttribution,
  promptText,
  queuedPromptAttachments,
  queuedPromptAttribution,
  type PromptItem,
} from "./message-prompt";
import { PromptBubble } from "./message-prompt-bubble";

const NO_ATTACHMENTS: PromptItem["attachments"] = [];
const OWN_PROMPT = { kind: "own" } as const;

function QueueEntryPrompt(props: {
  readonly row: QueuedPromptFeedRow;
  readonly env: MessageRowEnvironment;
  readonly store: ConversationStore;
}) {
  const m = useMessages();
  const { row, env, store } = props;
  const scope = useFeedRowScope();
  const entry = useConversationMeta(
    store,
    useCallback(
      (meta: ConversationMeta): QueuedPromptSnapshot | null =>
        meta.queue.entries.find(
          (candidate) => (candidate.clientPromptId ?? candidate.queueId) === row.key,
        ) ?? null,
      [row.key],
    ),
  );
  const attachments = useMemo(() => (entry ? queuedPromptAttachments(entry) : null), [entry]);
  if (!entry || !attachments) return null;
  const attribution = queuedPromptAttribution(entry);
  const { onEditQueuedPrompt } = env;
  return (
    <PromptBubble
      env={env}
      store={store}
      expansion={scope.feed.expansion}
      messageId={row.key}
      sessionId={scope.sessionId}
      text={promptText(entry.text, attribution)}
      attachments={attachments}
      attribution={attribution}
      statusLabel={m(msg("Queued"))}
      isGroupedWithNext={row.isGroupedWithNext}
      isEntering={isFreshMessage(entry.enqueuedAt, scope)}
      onEdit={
        onEditQueuedPrompt && canEditQueuedPrompt(entry) ? () => onEditQueuedPrompt(entry.queueId) : null
      }
    />
  );
}

function OptimisticPrompt(props: {
  readonly row: QueuedPromptFeedRow;
  readonly env: MessageRowEnvironment;
  readonly store: ConversationStore;
}) {
  const m = useMessages();
  const { row, env, store } = props;
  const scope = useFeedRowScope();
  const item = useConversationMeta(
    store,
    useCallback(
      (meta: ConversationMeta) =>
        meta.optimisticQueued.find((candidate) => candidate.id === row.key) ?? null,
      [row.key],
    ),
  );
  if (!item) return null;
  const attribution = promptAttribution(item);
  if (attribution.kind === "automation") return null;
  return (
    <PromptBubble
      env={env}
      store={store}
      expansion={scope.feed.expansion}
      messageId={row.key}
      sessionId={scope.sessionId}
      text={promptText(item.text, attribution)}
      attachments={item.attachments}
      attribution={attribution}
      statusLabel={m(msg("Queued"))}
      isGroupedWithNext={row.isGroupedWithNext}
      isEntering={isFreshMessage(item.timestamp, scope)}
      onEdit={null}
    />
  );
}

function SendingPrompt(props: {
  readonly row: QueuedPromptFeedRow;
  readonly env: MessageRowEnvironment;
  readonly store: ConversationStore;
}) {
  const { row, env, store } = props;
  const scope = useFeedRowScope();
  const pending = useConversationMeta(
    store,
    useCallback(
      (meta: ConversationMeta) =>
        meta.pendingText?.messageId === row.key ? meta.pendingText : null,
      [row.key],
    ),
  );
  if (!pending) return null;
  return (
    <PromptBubble
      env={env}
      store={store}
      expansion={scope.feed.expansion}
      messageId={row.key}
      sessionId={scope.sessionId}
      text={promptText(pending.text, OWN_PROMPT)}
      attachments={NO_ATTACHMENTS}
      attribution={OWN_PROMPT}
      statusLabel={env.formatMessageTime(pending.createdAt)}
      isGroupedWithNext={row.isGroupedWithNext}
      isEntering={isFreshMessage(Date.parse(pending.createdAt), scope)}
      onEdit={null}
    />
  );
}

export const QueuedPromptRow = memo(function QueuedPromptRow(props: {
  readonly row: QueuedPromptFeedRow;
  readonly env: MessageRowEnvironment;
}) {
  const { store } = useFeedRowScope();
  if (!store) return null;
  const Prompt =
    props.row.source === "queue"
      ? QueueEntryPrompt
      : props.row.source === "optimistic"
        ? OptimisticPrompt
        : SendingPrompt;
  return <Prompt row={props.row} env={props.env} store={store} />;
});
