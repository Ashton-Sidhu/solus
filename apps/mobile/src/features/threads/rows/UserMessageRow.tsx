import type { BackgroundCommandWake } from "@solus/client-core/background-command-wake";
import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationFeed } from "@solus-mobile/features/conversation/feed/conversation-feed";
import type { FeedExpansion } from "@solus-mobile/features/conversation/feed/feed-expansion";
import type { UserRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { useFeedOpen } from "@solus-mobile/features/conversation/feed/use-feed";
import { useTranscriptItem } from "@solus-mobile/features/threads/use-transcript-items";
import * as Haptics from "expo-haptics";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { memo, useCallback, useMemo } from "react";
import { Pressable, View, type ColorValue } from "react-native";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { BackgroundCommandRow } from "../BackgroundCommandRow";
import { ThreadContextDivider } from "../thread-context-divider";
import { ThreadDisclosureChevron } from "../thread-work-log";
import { MarkdownImageAvailableWidthContext } from "../ThreadMarkdownImage";
import { useFeedRowScope } from "./feed-row-scope";
import {
  isFreshMessage,
  messageTimeLabel,
  type MessageRowEnvironment,
} from "./message-environment";
import { PromptMarkdown } from "./message-markdown";
import { promptAttribution, promptSummaryLine, promptText, type PromptItem } from "./message-prompt";
import {
  PromptBubble,
  PromptCopyButton,
  USER_BUBBLE_HORIZONTAL_PADDING,
} from "./message-prompt-bubble";

function BackgroundCommandPrompt(props: {
  readonly expansion: FeedExpansion;
  readonly itemId: string;
  readonly command: BackgroundCommandWake;
}) {
  const { expansion } = props;
  const key = `background-command:${props.itemId}`;
  const expanded = useFeedOpen(expansion, key);
  return (
    <BackgroundCommandRow
      command={props.command}
      disclosure={{ expanded, toggle: () => expansion.toggle(key) }}
    />
  );
}

function CompactCommandDivider(props: {
  readonly feed: ConversationFeed;
  readonly itemId: string;
  readonly iconColor: ColorValue;
}) {
  const m = useMessages();
  const { feed, itemId } = props;
  const isActive = useListened(
    feed.changes,
    useCallback(() => {
      const summary = feed.summary();
      return summary.isWorking && summary.latestPromptId === itemId;
    }, [feed, itemId]),
  );
  return (
    <ThreadContextDivider
      label={isActive ? m(msg("Compacting context")) : m(msg("Context compaction"))}
      icon="arrow.down.right.and.arrow.up.left"
      iconColor={props.iconColor}
      active={isActive}
    />
  );
}

function AutomationPrompt(props: {
  readonly env: MessageRowEnvironment;
  readonly expansion: FeedExpansion;
  readonly sessionId: string;
  readonly item: PromptItem;
  readonly text: string;
  readonly automationId: string | null;
  readonly name: string | null;
}) {
  const gt = useGT();
  const { env, expansion, item, text, automationId, sessionId } = props;
  const key = `automation:${item.id}`;
  const expanded = useFeedOpen(expansion, key);
  const linkSource = useMemo(() => ({ sessionId, itemId: item.id }), [sessionId, item.id]);
  const summary = props.name ?? promptSummaryLine(text);
  const bubbleMaxWidth = env.isDuoColumns ? "85%" : env.userBubbleMaxWidth;
  const { onOpenAutomation } = env;
  return (
    <View className="mb-2 items-end">
      <View
        className="min-w-0 rounded-[20px]"
        style={{
          backgroundColor: env.userBubbleColor,
          maxWidth: bubbleMaxWidth,
          ...(expanded ? { width: bubbleMaxWidth } : null),
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Automation: {summary}", { summary })}
          accessibilityHint={
            expanded ? gt("Double tap to hide the prompt.") : gt("Double tap to show the prompt.")
          }
          accessibilityState={{ expanded }}
          hitSlop={4}
          className="min-h-10 flex-row items-center gap-1.5 px-3.5 py-2"
          onPress={() => {
            void Haptics.selectionAsync();
            expansion.toggle(key);
          }}
        >
          <SymbolView
            name="workflow"
            size={14}
            weight="medium"
            tintColorClassName="accent-user-bubble-foreground-muted"
            type="monochrome"
          />
          <Text className="font-t3-medium text-sm text-user-bubble-foreground-muted">
            <T>Automation</T>
          </Text>
          <Text numberOfLines={1} className="min-w-0 shrink text-sm text-user-bubble-foreground">
            {summary}
          </Text>
          <ThreadDisclosureChevron
            expanded={expanded}
            collapsedDirection="down"
            size={11}
            tintColor={env.iconSubtleColor}
          />
        </Pressable>
        {expanded ? (
          <View className="px-3.5 pb-2.5">
            <MarkdownImageAvailableWidthContext
              value={env.userBubbleMaxWidth - USER_BUBBLE_HORIZONTAL_PADDING * 2}
            >
              <PromptMarkdown
                text={text}
                textStyle={env.markdownStyles.user.nativeTextStyle}
                reviewCommentColors={env.reviewCommentColors}
                skills={env.skills}
                linkHandlers={env.linkHandlers}
                linkSource={linkSource}
                renderImage={env.renderImage}
              />
            </MarkdownImageAvailableWidthContext>
          </View>
        ) : null}
      </View>
      {expanded ? (
        <View className="mt-1 flex-row items-center justify-end gap-2 pr-0.5">
          {automationId !== null && onOpenAutomation ? (
            <Pressable
              accessibilityRole="link"
              hitSlop={6}
              onPress={() => onOpenAutomation(automationId)}
            >
              <Text className="font-t3-medium text-xs text-foreground-secondary">
                <T>Open automation</T>
              </Text>
            </Pressable>
          ) : null}
          <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
            {messageTimeLabel(env, item.timestamp)}
          </Text>
          <PromptCopyButton text={text} tintColor={env.iconSubtleColor} />
        </View>
      ) : null}
    </View>
  );
}

export const UserMessageRow = memo(function UserMessageRow(props: {
  readonly row: UserRow;
  readonly env: MessageRowEnvironment;
}) {
  const m = useMessages();
  const { row, env } = props;
  const scope = useFeedRowScope();
  const item = useTranscriptItem(scope.items, row.itemId);
  if (item?.kind !== "user") return null;
  const { expansion } = scope.feed;
  if (item.backgroundCommand) {
    return (
      <BackgroundCommandPrompt
        expansion={expansion}
        itemId={item.id}
        command={item.backgroundCommand}
      />
    );
  }
  if (row.isCompactCommand) {
    return (
      <CompactCommandDivider feed={scope.feed} itemId={item.id} iconColor={env.iconSubtleColor} />
    );
  }
  const attribution = promptAttribution(item);
  const text = promptText(item.text, attribution);
  const sessionId = item.sourceSessionId ?? scope.sessionId;
  if (attribution.kind === "automation") {
    return (
      <AutomationPrompt
        env={env}
        expansion={expansion}
        sessionId={sessionId}
        item={item}
        text={text}
        automationId={attribution.automationId}
        name={attribution.name}
      />
    );
  }
  return (
    <PromptBubble
      env={env}
      store={scope.store}
      expansion={expansion}
      messageId={item.id}
      sessionId={sessionId}
      text={text}
      attachments={item.attachments}
      attribution={attribution}
      statusLabel={
        item.delivery === "sending"
          ? m(msg("Pending", { $context: "message not yet sent" }))
          : item.delivery === "queued"
            ? m(msg("Queued"))
            : messageTimeLabel(env, item.timestamp)
      }
      isGroupedWithNext={row.isGroupedWithNext}
      isEntering={isFreshMessage(item.timestamp, scope)}
      onEdit={null}
    />
  );
});
