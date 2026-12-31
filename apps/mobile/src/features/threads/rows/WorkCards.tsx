import { useApp } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { useFeedOpen } from "@solus-mobile/features/conversation/feed/use-feed";
import type { TranscriptItem } from "@solus-mobile/features/conversation/lib/transcript-item";
import { useTranscriptItems } from "@solus-mobile/features/threads/use-transcript-items";
import type { WorkArtifact } from "@solus/contracts/session-artifacts";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { SelectableMarkdownText } from "../../../native/SelectableMarkdownText";
import { automationScheduleText } from "../../settings/automations/automation-settings";
import { InlineHtmlRender } from "../HtmlRenderWebView";
import { ArtifactRow } from "./ArtifactRow";
import { PublishWorkAction } from "./PublishWorkAction";
import { useFeedRowScope } from "./feed-row-scope";
import type { MessageRowEnvironment } from "./message-environment";

type DocumentItem = Extract<TranscriptItem, { kind: "document" }>;
type ArtifactItem = Extract<TranscriptItem, { kind: "artifact" }>;

export function DocumentCard({ item, env }: { item: DocumentItem; env: MessageRowEnvironment }) {
  const { hostId, feed } = useFeedRowScope();
  const key = `document:${item.id}`;
  const expanded = useFeedOpen(feed.expansion, key);
  const query = useApp().conversationResources.work;
  const work = useHostQuery(
    query,
    expanded && item.workId ? query.key(hostId, { workId: item.workId, version: item.contentVersion }) : null,
  );
  const markdown = work.data?.content ?? item.content;
  const type = work.data?.type ?? item.workType;
  const title = work.data?.title || item.title;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => feed.expansion.toggle(key)}
        className="min-h-12 flex-row items-center gap-3 p-3 active:bg-subtle"
      >
        <SymbolView name="doc.text" size={18} tintColor={env.iconSubtleColor} />
        <View className="min-w-0 flex-1 gap-1">
          <AppText numberOfLines={2} className="font-t3-medium text-sm">
            {title}
          </AppText>
          <AppText className="text-xs text-foreground-muted">
            {type === "slides" ? "Slides" : type === "artifact" ? "Artifact" : "Document"}
            {item.contentVersion ? ` · v${item.contentVersion}` : ""}
          </AppText>
        </View>
        <SymbolView
          name={expanded ? "chevron.up" : "chevron.down"}
          size={12}
          tintColor={env.iconSubtleColor}
        />
      </Pressable>
      {expanded && (
        <View className="gap-2 px-3 pb-3">
          {markdown && type === "artifact" ? (
            <InlineHtmlRender title={title} html={markdown} />
          ) : markdown ? (
            <SelectableMarkdownText
              markdown={markdown}
              textStyle={env.markdownStyles.assistant.nativeTextStyle}
            />
          ) : (
            <AppText className="text-sm text-foreground-muted">
              {work.isPending ? "Loading…" : "The document is unavailable."}
            </AppText>
          )}
          {work.error && (
            <Pressable accessibilityRole="button" onPress={work.refresh}>
              <AppText>Retry</AppText>
            </Pressable>
          )}
          <PublishWorkAction workId={item.workId} workType={type} title={title} />
        </View>
      )}
    </View>
  );
}

export function WorkCards({
  ids,
  linkedWorks,
  env,
}: {
  ids: readonly string[];
  linkedWorks: readonly (WorkArtifact | undefined)[];
  env: MessageRowEnvironment;
}) {
  const scope = useFeedRowScope();
  const items = useTranscriptItems(scope.items, ids);
  const [selected, setSelected] = useState<string | null>(null);
  const artifacts = items.filter((item): item is ArtifactItem => item.kind === "artifact");
  const current = artifacts.find((item) => item.id === selected) ?? artifacts.at(-1);
  if (current)
    return (
      <View className="gap-1">
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {artifacts.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: current === item }}
              onPress={() => setSelected(item.id)}
              className={
                current === item
                  ? "min-h-11 justify-center rounded-xl bg-subtle px-3"
                  : "min-h-11 justify-center px-3"
              }
            >
              <AppText numberOfLines={1} className="max-w-56 text-sm">
                {item.title} · v{item.contentVersion}
              </AppText>
            </Pressable>
          ))}
        </ScrollView>
        <ArtifactRow
          key={current.id}
          row={{ kind: "artifact", key: current.id, itemId: current.id }}
          env={env}
        />
      </View>
    );
  return (
    <View className="my-1 overflow-hidden rounded-xl border border-border bg-card">
      {items.map((item, index) => {
        if (item.kind !== "document") return null;
        const work = linkedWorks[ids[index] === item.id ? index : ids.indexOf(item.id)];
        const document = work
          ? { ...item, workId: work.workId, title: work.title || item.title, workType: work.workType }
          : item;
        return <DocumentCard key={item.id} item={document} env={env} />;
      })}
    </View>
  );
}

export function AutomationCard({
  item,
  env,
}: {
  item: Extract<TranscriptItem, { kind: "automation" }>;
  env: MessageRowEnvironment;
}) {
  const { hostId } = useFeedRowScope();
  const query = useApp().settingsReads.automations;
  const tasks = useHostQuery(query, query.key(hostId, null));
  const task = tasks.data?.find((task) =>
    item.automationId ? task.id === item.automationId : task.name === item.name,
  );
  const trigger = task?.trigger ?? item.trigger;
  const enabled = task?.enabled ?? item.enabled;
  const id = task?.id ?? item.automationId;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={!env.onOpenAutomation}
      onPress={() => env.onOpenAutomation?.(id ?? "")}
      className="my-1 min-h-12 flex-row items-center gap-3 rounded-xl border border-border bg-card p-3"
    >
      <SymbolView name="clock" size={18} tintColor={env.iconSubtleColor} />
      <View className="min-w-0 flex-1 gap-1">
        <AppText className="font-t3-medium text-sm">{task?.name ?? item.name}</AppText>
        <AppText className="text-xs text-foreground-muted">
          {trigger ? automationScheduleText(trigger) : "Automation"}
          {enabled === false ? " · Paused" : ""}
        </AppText>
      </View>
    </Pressable>
  );
}
