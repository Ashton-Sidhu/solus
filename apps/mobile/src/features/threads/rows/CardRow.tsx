import type { TranscriptItem } from "@solus-mobile/features/conversation/lib/transcript-item";
import type { ItemRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { ThreadMcpApp } from "@solus-mobile/features/threads/ThreadMcpApp";
import { useTranscriptItem, useTranscriptItems } from "@solus-mobile/features/threads/use-transcript-items";
import { openLineAudio, openLineLeftOut } from "@solus/client-core/tool-outputs";
import { ThreadToolAudio } from "@solus-mobile/features/threads/ThreadToolAudio";
import { memo, useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import { InlineHtmlRender } from "../HtmlRenderWebView";
import { ConversationCard, conversationImageProps } from "../ConversationCard";
import { ConversationMedia } from "../ConversationMedia";
import { ReviewCard } from "./ReviewCard";
import { AnswerCard } from "./ActivityCards";
import { AutomationCard } from "./WorkCards";
import { useFeedRowScope } from "./feed-row-scope";
import type { MessageRowEnvironment } from "./message-environment";

const SLIDE_GAP = 8;

export function GalleryRow({ ids, contentWidth }: { ids: readonly string[]; contentWidth: number }) {
  const { store, items } = useFeedRowScope();
  const gallery = useTranscriptItems(items, ids);
  const [index, setIndex] = useState(0);
  if (!store || contentWidth <= 0) return null;
  const slides = gallery
    .filter((item) => item.kind === "image" || item.kind === "browser_snapshot")
    .map((item) => ({ id: item.id, ...conversationImageProps(item) }));
  if (!slides.length) return null;
  if (slides.length === 1) {
    return (
      <View className="py-1">
        <ConversationMedia store={store} {...slides[0]!} />
      </View>
    );
  }
  const width = Math.round(contentWidth * 0.9);
  const stride = width + SLIDE_GAP;
  const height = Math.min(320, Math.round(width * 0.625));
  const current = Math.max(0, Math.min(index, slides.length - 1));
  return (
    <View className="gap-1 py-1">
      <FlatList
        key={stride}
        horizontal
        data={slides}
        initialScrollIndex={current}
        initialNumToRender={2}
        windowSize={3}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        directionalLockEnabled
        snapToInterval={stride}
        decelerationRate="fast"
        disableIntervalMomentum
        contentContainerStyle={{ paddingEnd: Math.max(0, contentWidth - stride) }}
        getItemLayout={(_, i) => ({ index: i, length: stride, offset: i * stride })}
        onMomentumScrollEnd={({ nativeEvent }) => setIndex(Math.round(nativeEvent.contentOffset.x / stride))}
        renderItem={({ item }) => (
          <View style={{ width, marginEnd: SLIDE_GAP }}>
            <ConversationMedia store={store} source={item.source} label={item.label} height={height} gallery={slides} />
          </View>
        )}
      />
      <AppText className="text-center text-xs tabular-nums text-foreground-muted">
        {current + 1} / {slides.length}
      </AppText>
    </View>
  );
}

export function ToolOutputs({ ids }: { ids: readonly string[] }) {
  const { store, items } = useFeedRowScope();
  const tools = useTranscriptItems(items, ids);
  return tools.map((item) => {
    if (item.kind !== "tool") return null;
    const outputs = {
      id: item.id,
      toolAudio: item.audio,
      toolLeftOut: item.leftOut,
      toolStatus: item.status,
    };
    return (
      <View key={item.id} className="gap-1 py-1">
        {store &&
          openLineAudio(outputs).map(({ audio, label }) => (
            <ThreadToolAudio key={audio.assetId} audio={audio} store={store} label={label} />
          ))}
        {openLineLeftOut(outputs).map((text, index) => (
          <AppText key={index} className="text-xs text-foreground-muted">
            {text}
          </AppText>
        ))}
      </View>
    );
  });
}

export const CardRow = memo(function CardRow({
  row,
  env,
}: {
  readonly row: ItemRow;
  readonly env: MessageRowEnvironment;
}) {
  const { store, items } = useFeedRowScope();
  const item = useTranscriptItem(items, row.itemId);
  if (!item) return null;
  if (row.kind === "live-app") return store ? <ThreadMcpApp store={store} id={row.itemId} /> : null;
  if (item.kind === "review") return <ReviewCard state={item.state} />;
  if (item.kind === "inline_html") return <InlineHtmlRender html={item.html} title={item.title} />;
  if (item.kind === "answer" || item.kind === "tool") return <AnswerCard item={item} />;
  if (item.kind === "automation") return <AutomationCard item={item} env={env} />;
  if (item.kind === "task") return <TaskCard item={item} env={env} />;
  if (!store && item.kind === "plan") return <AppText selectable>{item.content}</AppText>;
  return store ? <ConversationCard store={store} item={item} /> : null;
});

function TaskCard({
  item,
  env,
}: {
  item: Extract<TranscriptItem, { kind: "task" }>;
  env: MessageRowEnvironment;
}) {
  const { hostId } = useFeedRowScope();
  const selectDetail = useSelectWorkspaceDetail();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        selectDetail({
          name: "Issue",
          params: {
            environmentId: hostId,
            projectId: "~",
            tracker: "issue",
            scope: "issue",
            issueKey: item.issueId,
          },
        })
      }
      className="my-1 min-h-12 flex-row items-center gap-3 rounded-xl border border-border bg-card p-3"
    >
      <SymbolView name="checkmark.circle" size={18} tintColor={env.iconSubtleColor} />
      <View className="min-w-0 flex-1 gap-1">
        <AppText className="text-xs text-foreground-muted">Issue</AppText>
        <AppText className="font-t3-medium text-sm">{item.title}</AppText>
      </View>
      <SymbolView name="chevron.right" size={12} tintColor={env.iconSubtleColor} />
    </Pressable>
  );
}
