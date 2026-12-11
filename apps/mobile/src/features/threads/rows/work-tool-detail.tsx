import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { ToolItem } from "@solus-mobile/features/conversation/lib/tool-item";
import { ThreadToolAudio } from "@solus-mobile/features/threads/ThreadToolAudio";
import {
  toolDetailImages,
  toolExpandedBody,
  toolReplyText,
} from "@solus-mobile/features/threads/thread-work-log-presentation";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { viewedImagePath } from "@solus/client-core/viewed-workspace-image";
import { useGT } from "gt-react-native";
import { useEffect, useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";

import { AppText as Text } from "../../../components/ui/AppText";
import { m } from "../../../i18n/messages";
import { cn } from "../../../lib/cn";
import { ConversationMedia } from "../ConversationMedia";
import { THREAD_DISCLOSURE_TRANSITION_MS } from "../thread-work-log";
import { MarkdownImageAvailableWidthContext } from "../ThreadMarkdownImage";
import { useFeedRowScope } from "./feed-row-scope";
import { WorkCommandText, WorkJsonText } from "./work-code-text";
import type { WorkRowEnvironment } from "./work-environment";

const DETAIL_LAYOUT_TRANSITION = LinearTransition.duration(THREAD_DISCLOSURE_TRANSITION_MS);
const DETAIL_ENTER_TRANSITION = FadeIn.duration(140);
const DETAIL_EXIT_TRANSITION = FadeOut.duration(120);

const fullInputReads = new WeakMap<ConversationStore, Map<string, Promise<string>>>();

function readFullInput(store: ConversationStore, key: string): Promise<string> {
  let reads = fullInputReads.get(store);
  if (!reads) {
    reads = new Map();
    fullInputReads.set(store, reads);
  }
  const held = reads.get(key);
  if (held) return held;
  const read = store.controller.readToolInput(key);
  reads.set(key, read);
  read.catch(() => reads.delete(key));
  return read;
}

interface FullInputAnswer {
  readonly key: string;
  readonly input?: string;
  readonly error?: string;
}

function useFullToolInput(store: ConversationStore | null, item: ToolItem) {
  const key = store ? item.toolInputKey : undefined;
  const [answer, setAnswer] = useState<FullInputAnswer | null>(null);
  useEffect(() => {
    if (!store || !key) return;
    let active = true;
    readFullInput(store, key).then(
      (input) => {
        if (active) setAnswer({ key, input });
      },
      (error: unknown) => {
        if (active) setAnswer({ key, error: errorDisplayMessage(error, m) ?? String(error) });
      },
    );
    return () => {
      active = false;
    };
  }, [store, key]);
  const current = answer?.key === key ? answer : null;
  return {
    input: current?.input ?? item.input,
    isLoading: key !== undefined && current === null,
    error: current?.error ?? null,
  };
}

function WorkToolResult(props: {
  readonly item: ToolItem;
  readonly store: ConversationStore | null;
}) {
  const { item, store } = props;
  const gt = useGT();
  return (
    <>
      {item.progress?.message ? (
        <Text className="pb-1 text-xs text-foreground-muted">{item.progress.message}</Text>
      ) : null}
      {item.children?.order.map((id) => {
        const child = item.children?.items.get(id);
        return child?.kind === "tool" ? <WorkToolResult key={id} item={child} store={store} /> : null;
      })}
      {store
        ? toolDetailImages(item).map((image, index) => (
            <View key={image.assetId} className="pb-1.5">
              <ConversationMedia
                store={store}
                source={{ assetId: image.assetId }}
                label={gt("Tool image {index}", { index: index + 1 })}
              />
            </View>
          ))
        : null}
      {store
        ? item.audio?.map((audio, index) => (
            <View key={audio.assetId} className="pb-1.5">
              <ThreadToolAudio
                audio={audio}
                label={gt("Tool audio {index}", { index: index + 1 })}
                store={store}
              />
            </View>
          ))
        : null}
    </>
  );
}

export function WorkToolDetail(props: {
  readonly item: ToolItem;
  readonly env: WorkRowEnvironment;
}) {
  const { item, env } = props;
  const gt = useGT();
  const { store } = useFeedRowScope();
  const full = useFullToolInput(store, item);
  const body = useMemo(
    () =>
      toolExpandedBody({
        toolName: item.toolName,
        input: full.input,
        status: item.status,
        errorHead: item.errorHead,
      }),
    [item.toolName, full.input, item.status, item.errorHead],
  );
  const reply = useMemo(() => toolReplyText(item, false), [item]);
  const viewedImage =
    item.viewedImagePath ?? viewedImagePath(item.toolName, item.input, item.status);
  const loadState = full.isLoading ? gt("Loading…") : full.error;

  return (
    <Animated.View
      entering={DETAIL_ENTER_TRANSITION}
      exiting={DETAIL_EXIT_TRANSITION}
      layout={DETAIL_LAYOUT_TRANSITION}
      className="pb-1 pt-0.5"
    >
      <WorkToolResult item={item} store={store} />
      {viewedImage ? (
        <MarkdownImageAvailableWidthContext value={env.markdownContentWidth}>
          <View className="pb-1.5">{env.renderViewedImage(viewedImage)}</View>
        </MarkdownImageAvailableWidthContext>
      ) : null}
      <ScrollView
        nestedScrollEnabled
        directionalLockEnabled
        showsVerticalScrollIndicator
        className="max-h-60"
        contentContainerStyle={{ paddingRight: 8 }}
      >
        {body.code?.language === "bash" ? (
          <WorkCommandText command={body.code.code} theme={env.themeAppearance} />
        ) : body.code ? (
          <WorkJsonText code={body.code.code} theme={env.themeAppearance} />
        ) : null}
        {body.text ? (
          <Text
            selectable
            className={cn(
              "font-mono text-2xs leading-normal text-foreground-muted",
              body.code && "mt-1.5",
            )}
          >
            {body.text}
          </Text>
        ) : null}
        {loadState ? (
          <Text className="mt-1.5 font-mono text-2xs leading-normal text-foreground-muted">
            {loadState}
          </Text>
        ) : null}
        {reply ? (
          <Text
            selectable
            className="mt-1.5 font-mono text-2xs leading-normal text-foreground-muted"
          >
            {reply}
          </Text>
        ) : null}
        {item.childCount > 0 ? (
          <Text className="mt-1.5 font-mono text-2xs leading-normal text-foreground-muted">
            {gt(
              "{count, plural, one {{count} nested tool call} other {{count} nested tool calls}}",
              { count: item.childCount },
            )}
          </Text>
        ) : null}
      </ScrollView>
    </Animated.View>
  );
}
