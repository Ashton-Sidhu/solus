import type { AssistantRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { useTranscriptItem } from "@solus-mobile/features/threads/use-transcript-items";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { memo, useMemo, useState } from "react";
import { Platform, Pressable, Share, View, type ColorValue } from "react-native";
import Animated, { Easing, FadeIn, ReduceMotion } from "react-native-reanimated";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { hasWideMarkdownBlock } from "../../../lib/wideMarkdownBlocks";
import { CopyTextButton } from "../CopyTextButton";
import {
  MarkdownImageAvailableWidthContext,
  MarkdownReplyImageSizesContext,
} from "../ThreadMarkdownImage";
import { useFeedRowScope } from "./feed-row-scope";
import {
  isFreshMessage,
  messageTimeLabel,
  type MessageRowEnvironment,
} from "./message-environment";
import { PullRequestCards } from "./TurnResources";
import { ReplyMarkdown } from "./message-markdown";

const WIDE_MARKDOWN_BLOCK_OPTIONS = {
  includeBlockquotes: Platform.OS === "ios",
  includeOrderedLists: Platform.OS === "android",
} as const;

const REPLY_ENTERING = FadeIn.duration(160)
  .easing(Easing.out(Easing.cubic))
  .reduceMotion(ReduceMotion.System);

function ReplyActionButton(props: {
  readonly accessibilityLabel: string;
  readonly icon: AppSymbolName;
  readonly iconColor: ColorValue;
  readonly size: MessageRowEnvironment["replyActionSize"];
  readonly isBusy: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.isBusy}
      onPress={props.onPress}
      className="h-7 w-7 items-center justify-center disabled:opacity-40"
      style={
        Platform.OS === "android"
          ? { width: props.size.button, height: props.size.button }
          : undefined
      }
    >
      {props.isBusy ? (
        <AppActivityIndicator size="small" />
      ) : (
        <SymbolView
          name={props.icon}
          size={props.size.icon}
          tintColor={props.iconColor}
          type="monochrome"
        />
      )}
    </Pressable>
  );
}

function ReplyForkButton(props: {
  readonly iconColor: ColorValue;
  readonly size: MessageRowEnvironment["replyActionSize"];
  readonly onFork: () => Promise<void>;
}) {
  const gt = useGT();
  const [isBusy, setIsBusy] = useState(false);
  return (
    <ReplyActionButton
      accessibilityLabel={gt("Fork from this response")}
      icon="arrow.triangle.branch"
      iconColor={props.iconColor}
      size={props.size}
      isBusy={isBusy}
      onPress={() => {
        const finish = () => setIsBusy(false);
        setIsBusy(true);
        void Haptics.selectionAsync();
        props.onFork().then(finish, finish);
      }}
    />
  );
}

export const AssistantMessageRow = memo(function AssistantMessageRow(props: {
  readonly row: AssistantRow;
  readonly env: MessageRowEnvironment;
}) {
  const m = useMessages();
  const { row, env } = props;
  const scope = useFeedRowScope();
  const item = useTranscriptItem(scope.items, row.itemId);
  const sourceSessionId =
    (item?.kind === "assistant" ? item.sourceSessionId : undefined) ?? scope.sessionId;
  const linkSource = useMemo(
    () => ({ sessionId: sourceSessionId, itemId: row.itemId }),
    [sourceSessionId, row.itemId],
  );
  const { store } = scope;
  const quote = useMemo(
    () =>
      store
        ? (quoted: string) => {
            if (quoted.trim()) store.quoteInReply(quoted);
          }
        : null,
    [store],
  );
  if (item?.kind !== "assistant") return null;
  const text = item.text.slice(row.start, row.end);
  if (text.trim().length === 0) return null;
  const isStreaming = item.streaming === true;
  const showsActions = row.isTerminal && !isStreaming;
  const { forkPointId } = item;
  const { onForkReply } = env;
  const renderText = (markdown: string, key: number) => (
    <ReplyMarkdown
      key={key}
      markdown={markdown}
      isStreaming={isStreaming}
      replyLayout={markdown === text ? item.replyHtmlLayout : undefined}
      frameWidth={env.markdownContentWidth}
      textStyle={env.markdownStyles.assistant.nativeTextStyle}
      iconColor={env.iconSubtleColor}
      linkHandlers={env.linkHandlers}
      linkSource={linkSource}
      renderImage={env.renderImage}
      skills={env.skills}
      onQuote={quote}
      onUseArtifactTemplate={env.onUseArtifactTemplate}
    />
  );
  return (
    <Animated.View
      className={cn(
        showsActions ? "mb-5 px-1" : "mb-1 px-1",
        hasWideMarkdownBlock(text, WIDE_MARKDOWN_BLOCK_OPTIONS) && "w-full",
      )}
      {...(isFreshMessage(item.timestamp, scope) ? { entering: REPLY_ENTERING } : {})}
    >
      <MarkdownImageAvailableWidthContext value={env.markdownContentWidth}>
        <MarkdownReplyImageSizesContext value={item.replyImageSizes}>
          {row.segments && !item.replyHtmlLayout?.length
            ? row.segments.map((part, index) =>
                part.kind === "text" ? (
                  renderText(part.text, index)
                ) : (
                  <PullRequestCards key={index} links={part.links} />
                ),
              )
            : renderText(text, 0)}
          {item.replyHtmlLayout?.length
            ? row.segments?.map((part, index) =>
                part.kind === "pull-requests" ? <PullRequestCards key={index} links={part.links} /> : null,
              )
            : null}
        </MarkdownReplyImageSizesContext>
      </MarkdownImageAvailableWidthContext>
      {showsActions ? (
        <View className="mt-1 flex-row items-center gap-1">
          <CopyTextButton
            accessibilityLabel={m(msg("Copy message"))}
            text={text}
            tintColor={env.iconSubtleColor}
            buttonSize={env.replyActionSize.button}
            iconSize={env.replyActionSize.icon}
          />
          <ReplyActionButton
            accessibilityLabel={m(msg("Share response"))}
            icon="square.and.arrow.up"
            iconColor={env.iconSubtleColor}
            size={env.replyActionSize}
            isBusy={false}
            onPress={() => {
              void Haptics.selectionAsync();
              Share.share({ message: text }).catch((cause: unknown) =>
                console.error("Failed to share response.", cause),
              );
            }}
          />
          {forkPointId && onForkReply ? (
            <ReplyForkButton
              iconColor={env.iconSubtleColor}
              size={env.replyActionSize}
              onFork={() => onForkReply({ itemId: item.id, sourceSessionId, forkPointId })}
            />
          ) : null}
          <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
            {messageTimeLabel(env, item.timestamp)}
          </Text>
        </View>
      ) : null}
    </Animated.View>
  );
});
