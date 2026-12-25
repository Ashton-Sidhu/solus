import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { FeedExpansion } from "@solus-mobile/features/conversation/feed/feed-expansion";
import { useFeedOpen } from "@solus-mobile/features/conversation/feed/use-feed";
import type { MessageAttachment } from "@solus-mobile/features/conversation/lib/message-attachments";
import { composerFileLinksToPlainText } from "@solus-mobile/lib/shared/composerInlineTokens";
import { PROMPT_LINK_MAX_PROMPT_LENGTH } from "@solus-mobile/lib/shared/promptLinks";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { useMemo } from "react";
import { Platform, Pressable, View, type ColorValue } from "react-native";
import Animated, { Easing, FadeInDown, ReduceMotion } from "react-native-reanimated";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Menu } from "../../../components/ui/Menu";
import { cn } from "../../../lib/cn";
import { hasWideMarkdownBlock } from "../../../lib/wideMarkdownBlocks";
import { copyPromptLink } from "../../prompt-links/prompt-link-actions";
import { CollapsibleUserMessageBody } from "../CollapsibleUserMessageBody";
import { CopyTextButton } from "../CopyTextButton";
import { GuestBubbleTint, GuestMessageName } from "../guestMessageStyle";
import { ThreadDisclosureChevron } from "../thread-work-log";
import { MarkdownImageAvailableWidthContext } from "../ThreadMarkdownImage";
import type { MessageRowEnvironment } from "./message-environment";
import { PromptMarkdown } from "./message-markdown";
import {
  isImageAttachment,
  isMediaAttachment,
  isPlainFileAttachment,
  MessageAttachmentFile,
  MessageAttachmentImage,
  MessageAttachmentVideo,
  MessageMedia,
} from "./message-media";
import { promptSummaryLine, type PromptAttribution } from "./message-prompt";

export const USER_BUBBLE_HORIZONTAL_PADDING = 3.5 * 3.5;

const WIDE_MARKDOWN_BLOCK_OPTIONS = {
  includeBlockquotes: Platform.OS === "ios",
  includeOrderedLists: Platform.OS === "android",
} as const;

const PROMPT_ENTERING = FadeInDown.duration(180)
  .easing(Easing.out(Easing.cubic))
  .withInitialValues({ opacity: 0, transform: [{ translateY: 10 }] })
  .reduceMotion(ReduceMotion.System);

const COPY_MENU_ACTIONS = [
  { id: "copy-prompt-link", title: msg("Copy prompt link"), image: "link" },
];

export function PromptCopyButton(props: { readonly text: string; readonly tintColor: ColorValue }) {
  const gt = useGT();
  const m = useMessages();
  const button = (
    <CopyTextButton
      accessibilityLabel={gt("Copy message")}
      text={props.text}
      tintColor={props.tintColor}
      buttonSize={28}
      iconSize={13}
    />
  );
  if (props.text.length > PROMPT_LINK_MAX_PROMPT_LENGTH) return button;
  return (
    <Menu
      actions={COPY_MENU_ACTIONS.map((action) => ({ ...action, title: m(action.title) }))}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "copy-prompt-link") void copyPromptLink(props.text);
      }}
      shouldOpenOnLongPress
    >
      {button}
    </Menu>
  );
}

function SenderPromptHeader(props: {
  readonly attribution: Extract<PromptAttribution, { kind: "agent" | "service" }>;
  readonly summary: string;
  readonly isExpanded: boolean;
  readonly onToggle: () => void;
  readonly onOpenSender: (() => void) | null;
  readonly iconColor: ColorValue;
}) {
  const gt = useGT();
  const { attribution } = props;
  const forwarded = attribution.kind === "agent" ? attribution.forwarded : undefined;
  const showSummary = !forwarded || !props.isExpanded;
  const label = forwarded
    ? forwarded.author
      ? gt("Forwarded from {author}", { author: forwarded.author })
      : gt("Forwarded message")
    : attribution.kind === "service"
      ? attribution.name
      : attribution.title?.trim() || gt("Agent");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("{label}: {summary}", { label, summary: props.summary })}
      accessibilityHint={
        props.isExpanded
          ? gt("Double tap to hide the message.")
          : gt("Double tap to show the message.")
      }
      accessibilityState={{ expanded: props.isExpanded }}
      hitSlop={4}
      className="min-h-10 flex-row items-center gap-1.5 px-3.5 py-2"
      onPress={() => {
        void Haptics.selectionAsync();
        props.onToggle();
      }}
    >
      <SymbolView
        name={
          forwarded
            ? "arrowshape.turn.up.right"
            : props.attribution.kind === "service"
              ? "square.grid.2x2"
              : "bubble.left.and.bubble.right"
        }
        size={14}
        weight="medium"
        tintColorClassName="accent-user-bubble-foreground-muted"
        type="monochrome"
      />
      {props.onOpenSender ? (
        <Pressable
          accessibilityRole="link"
          hitSlop={4}
          onPress={props.onOpenSender}
          className={showSummary ? "max-w-[50%] shrink-0" : "flex-1"}
        >
          <Text numberOfLines={1} className="font-t3-medium text-sm text-user-bubble-foreground-muted underline">
            {label}
          </Text>
        </Pressable>
      ) : (
        <Text
          numberOfLines={1}
          className={`font-t3-medium text-sm text-user-bubble-foreground-muted ${showSummary ? "max-w-[50%] shrink-0" : "flex-1"}`}
        >
          {label}
        </Text>
      )}
      {showSummary ? (
        <Text numberOfLines={1} className="min-w-0 shrink text-sm text-user-bubble-foreground">
          {props.summary}
        </Text>
      ) : null}
      <ThreadDisclosureChevron
        expanded={props.isExpanded}
        collapsedDirection="down"
        size={11}
        tintColor={props.iconColor}
      />
    </Pressable>
  );
}

function agentLink(attribution: PromptAttribution, open: MessageRowEnvironment["onOpenSession"]) {
  if (attribution.kind !== "agent" || !open) return null;
  const { sessionId, hostId } = attribution;
  return sessionId ? () => open(sessionId, hostId) : null;
}

function AgentAssignment({ attribution }: { attribution: PromptAttribution }) {
  const gt = useGT();
  if (attribution.kind !== "agent") return null;
  const assignment = attribution.forwarded?.assignment;
  if (!assignment) return null;
  return (
    <View className="gap-1 border-t border-user-bubble-foreground/10 pt-2">
      <Text className="font-t3-medium text-xs text-user-bubble-foreground-muted">
        {gt("Assignment from {agent}", { agent: attribution.title || gt("Agent") })}
      </Text>
      <Text className="text-sm text-user-bubble-foreground">{assignment}</Text>
    </View>
  );
}

export function PromptBubble(props: {
  readonly env: MessageRowEnvironment;
  readonly store: ConversationStore | null;
  readonly expansion: FeedExpansion;
  readonly messageId: string;
  readonly sessionId: string;
  readonly text: string;
  readonly attachments: ReadonlyArray<MessageAttachment>;
  readonly attribution: Exclude<PromptAttribution, { kind: "automation" }>;
  readonly statusLabel: string;
  readonly isGroupedWithNext: boolean;
  readonly isEntering: boolean;
  readonly onEdit: (() => void) | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { env, store, expansion, messageId, sessionId, text, attachments, attribution } = props;
  const messageKey = `user-message:${messageId}`;
  const agentKey = `agent-message:${messageId}`;
  const isMessageExpanded = useFeedOpen(expansion, messageKey);
  const isSenderExpanded = useFeedOpen(expansion, agentKey);
  const linkSource = useMemo(() => ({ sessionId, itemId: messageId }), [sessionId, messageId]);
  const hasSender = attribution.kind === "agent" || attribution.kind === "service";
  const isBodyVisible = !hasSender || isSenderExpanded;
  const hasText = text.trim().length > 0;
  const hasStandaloneMedia = !hasSender && attribution.kind !== "suggested";
  const allMedia = attachments.filter(isMediaAttachment);
  const media = hasStandaloneMedia ? allMedia : [];
  const bubbleAttachments = hasStandaloneMedia
    ? attachments.filter((attachment) => !isMediaAttachment(attachment))
    : attachments;
  const fileCards =
    hasStandaloneMedia &&
    !hasText &&
    attachments.length > 0 &&
    attachments.every(isPlainFileAttachment)
      ? attachments.filter(isPlainFileAttachment)
      : null;
  const hasBubble = fileCards === null && (hasSender || hasText || bubbleAttachments.length > 0);
  const bubbleMaxWidth = env.isDuoColumns ? "85%" : env.userBubbleMaxWidth;
  const contentMaxWidth = env.userBubbleMaxWidth - USER_BUBBLE_HORIZONTAL_PADDING * 2;
  const openAgent = agentLink(attribution, env.onOpenSession);
  const { onEdit } = props;

  return (
    <Animated.View
      className={cn("items-end", props.isGroupedWithNext ? "mb-1" : "mb-2")}
      {...(props.isEntering ? { entering: PROMPT_ENTERING } : {})}
    >
      {attribution.kind === "host" ? (
        <Text className="mb-1 pr-1 font-t3-medium text-2xs text-foreground-muted opacity-60">
          {m(msg("Sent by Solus"))}
        </Text>
      ) : null}
      {attribution.kind === "suggested" ? <GuestMessageName name={attribution.name} /> : null}
      {media.length > 0 ? (
        <View className={hasBubble ? "mb-2" : undefined} style={{ width: bubbleMaxWidth }}>
          <MessageMedia
            media={media}
            messageId={messageId}
            sessionId={sessionId}
            store={store}
            maxWidth={env.userBubbleMaxWidth}
            onPressPreview={env.onPressPreview}
            onPlaybackStart={env.onPlaybackStart}
          />
        </View>
      ) : null}
      {fileCards ? (
        <View className="items-end" style={{ maxWidth: bubbleMaxWidth }}>
          {fileCards.map((file) => (
            <MessageAttachmentFile
              key={file.key}
              attachment={file}
              store={store}
              isStandalone
              onOpenFile={env.onOpenFile}
              onPlaybackStart={env.onPlaybackStart}
            />
          ))}
        </View>
      ) : null}
      {hasBubble ? (
        <View
          className="min-w-0 rounded-[20px]"
          style={{
            backgroundColor: env.userBubbleColor,
            maxWidth: bubbleMaxWidth,
            ...(!isBodyVisible
              ? null
              : text.includes("<review_comment")
                ? { width: env.reviewCommentBubbleWidth }
                : hasWideMarkdownBlock(text, WIDE_MARKDOWN_BLOCK_OPTIONS) || hasSender
                  ? { width: bubbleMaxWidth }
                  : null),
          }}
        >
          {attribution.kind === "suggested" ? <GuestBubbleTint /> : null}
          {attribution.kind === "agent" || attribution.kind === "service" ? (
            <SenderPromptHeader
              attribution={attribution}
              summary={composerFileLinksToPlainText(promptSummaryLine(text)).trim()}
              isExpanded={isSenderExpanded}
              onToggle={() => expansion.toggle(agentKey)}
              onOpenSender={openAgent}
              iconColor={env.iconSubtleColor}
            />
          ) : null}
          {isBodyVisible ? (
            <View className={cn("gap-2 px-3.5 pb-2.5", !hasSender && "pt-2.5")}>
              {bubbleAttachments.length > 0 ? (
                <View className="gap-2">
                  {bubbleAttachments.map((attachment) => {
                    if (isImageAttachment(attachment)) {
                      return (
                        <MessageAttachmentImage
                          key={attachment.key}
                          attachment={attachment}
                          messageId={messageId}
                          mediaIndex={allMedia.indexOf(attachment)}
                          store={store}
                          className="aspect-[1.3] w-full rounded-[14px] bg-user-bubble-foreground/15"
                          maxWidth={undefined}
                          height={undefined}
                          onPressPreview={env.onPressPreview}
                        />
                      );
                    }
                    if (attachment.kind === "local-video" || attachment.video) {
                      return (
                        <View key={attachment.key} className="my-1" style={{ width: 224, maxWidth: "100%" }}>
                          <MessageAttachmentVideo
                            attachment={attachment}
                            messageId={messageId}
                            mediaIndex={allMedia.indexOf(attachment)}
                            sessionId={sessionId}
                            store={store}
                            onPlaybackStart={env.onPlaybackStart}
                          />
                        </View>
                      );
                    }
                    return (
                      <MessageAttachmentFile
                        key={attachment.key}
                        attachment={attachment}
                        store={store}
                        isStandalone={false}
                        onOpenFile={env.onOpenFile}
                        onPlaybackStart={env.onPlaybackStart}
                      />
                    );
                  })}
                </View>
              ) : null}
              {hasText ? (
                <MarkdownImageAvailableWidthContext value={contentMaxWidth}>
                  <CollapsibleUserMessageBody
                    collapsible={!hasSender}
                    expanded={isMessageExpanded}
                    onToggle={() => expansion.toggle(messageKey)}
                    bubbleColor={env.userBubbleColor}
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
                  </CollapsibleUserMessageBody>
                </MarkdownImageAvailableWidthContext>
              ) : null}
              <AgentAssignment attribution={attribution} />
            </View>
          ) : null}
        </View>
      ) : null}
      {isBodyVisible ? (
        <View className="mt-1 flex-row items-center justify-end gap-1 pr-0.5">
          {attribution.kind === "service" && attribution.sponsor !== null ? (
            <Text className="shrink font-t3-medium text-xs text-foreground-secondary" numberOfLines={1}>
              {gt("For {name}", { name: attribution.sponsor })}
            </Text>
          ) : null}
          <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
            {props.statusLabel}
          </Text>
          {onEdit ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={m(msg("Edit pending message"))}
              hitSlop={8}
              className="size-7 items-center justify-center"
              onPress={onEdit}
            >
              <SymbolView name="pencil" size={14} tintColor={env.iconSubtleColor} />
            </Pressable>
          ) : null}
          {hasText ? <PromptCopyButton text={text} tintColor={env.iconSubtleColor} /> : null}
        </View>
      ) : null}
    </Animated.View>
  );
}
