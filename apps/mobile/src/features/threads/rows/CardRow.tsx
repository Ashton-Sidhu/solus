import type { TranscriptItem } from "@solus-mobile/features/conversation/lib/transcript-item";
import type { ItemRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { ThreadMcpApp } from "@solus-mobile/features/threads/ThreadMcpApp";
import { useTranscriptItem, useTranscriptItems } from "@solus-mobile/features/threads/use-transcript-items";
import { openLineAudio, openLineLeftOut } from "@solus/client-core/tool-outputs";
import { ThreadToolAudio } from "@solus-mobile/features/threads/ThreadToolAudio";
import { memo } from "react";
import { Pressable, View } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import { InlineHtmlRender } from "../HtmlRenderWebView";
import { ConversationCard } from "../ConversationCard";
import { ReviewCard } from "./ReviewCard";
import { AnswerCard } from "./ActivityCards";
import { AutomationCard } from "./WorkCards";
import { useFeedRowScope } from "./feed-row-scope";
import type { MessageRowEnvironment } from "./message-environment";

export function GalleryRow({ ids }: { ids: readonly string[] }) {
  const { store, items } = useFeedRowScope();
  const gallery = useTranscriptItems(items, ids);
  if (!store) return null;
  return (
    <View className="flex-row flex-wrap py-1">
      {gallery.map((item) =>
        item.kind === "image" || item.kind === "browser_snapshot" ? (
          <View key={item.id} className={ids.length > 1 ? "w-1/2 p-1" : "w-full"}>
            <ConversationCard store={store} item={item} />
          </View>
        ) : null,
      )}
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
  if (item.kind === "update")
    return (
      <Pressable
        accessibilityRole="button"
        disabled={!env.onOpenSession}
        onPress={() => env.onOpenSession?.(item.line.sessionId, item.line.serverId)}
        className="min-h-11 justify-center px-1 py-2"
      >
        <AppText className="text-sm text-foreground-muted">
          <AppText className="font-t3-medium">{item.line.title}</AppText> {item.line.text}
        </AppText>
      </Pressable>
    );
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
