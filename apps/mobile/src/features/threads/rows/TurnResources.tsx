import { useNavigation } from "@react-navigation/native";
import { useApp, useListened } from "@solus-mobile/app/app-context";
import { useFeedOpen } from "@solus-mobile/features/conversation/feed/use-feed";
import type { ChangesRow, TurnLink } from "@solus-mobile/features/conversation/feed/feed-rows";
import { artifactChip } from "@solus/client-core/session-artifact-chips";
import { sessionTurnDiffText } from "@solus/client-core/session-cloud-read-text";
import { Pressable, ScrollView, View } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import { listedIssueParams } from "../../issues/issueParams";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import { DocumentCard } from "./WorkCards";
import { useFeedRowScope } from "./feed-row-scope";
import type { MessageRowEnvironment } from "./message-environment";

export function TurnLinks({
  artifacts,
  env,
}: {
  artifacts: readonly TurnLink[];
  env: MessageRowEnvironment;
}) {
  const { hostId } = useFeedRowScope();
  const selectDetail = useSelectWorkspaceDetail();
  return (
    <View className="gap-1 py-1">
      {artifacts.map((item, index) => {
        if (item.kind === "work")
          return (
            <DocumentCard
              key={item.workId}
              env={env}
              item={{ ...item, id: `linked:${item.workId}`, kind: "document" }}
            />
          );
        const { label, note } = artifactChip(item);
        const open =
          item.kind === "issue"
            ? () =>
                selectDetail({
                  name: "Issue",
                  params: listedIssueParams(hostId, {
                    id: item.link.issueId,
                    providerId: item.link.providerId,
                  }),
                })
            : item.hostId !== hostId
              ? undefined
              : item.kind === "automation"
                ? () => env.onOpenAutomation?.(item.automationId)
                : item.kind === "app"
                  ? undefined
                  : () => env.onOpenFile({ hostPath: item.path, name: label, mimeType: undefined });
        return (
          <Pressable
            key={index}
            accessibilityRole={open ? "button" : "text"}
            disabled={!open}
            onPress={open}
            className="min-h-11 justify-center rounded-xl border border-border bg-card px-3 py-2 active:bg-subtle"
          >
            <AppText className="font-t3-medium text-sm" numberOfLines={2}>
              {item.kind === "issue" && label !== item.link.title ? `${label} · ${item.link.title}` : label}
              {note ? ` · ${note}` : ""}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

function CloudChanges({ row }: { row: ChangesRow }) {
  const { feed, sessionId } = useFeedRowScope();
  const { cloudHistory } = useApp();
  const state = useListened(cloudHistory.changes, () => cloudHistory.diffOf(sessionId, row.index));
  const expanded = useFeedOpen(feed.expansion, row.key);
  const text =
    state.kind === "loaded"
      ? state.diff.status === "available"
        ? state.diff.patch
        : sessionTurnDiffText(state.diff)
      : state.kind === "error"
        ? state.message
        : "Loading…";
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        className="min-h-11 justify-center"
        onPress={() => {
          feed.expansion.toggle(row.key);
          if (!expanded) void cloudHistory.loadDiff(sessionId, row.index);
        }}
      >
        <AppText className="font-t3-medium text-sm">{expanded ? "Hide changes" : "Show changes"}</AppText>
      </Pressable>
      {expanded && (
        <ScrollView nestedScrollEnabled className="max-h-96 rounded-xl bg-subtle p-3">
          <AppText selectable className="text-xs">
            {text}
          </AppText>
        </ScrollView>
      )}
    </View>
  );
}

export function TurnChanges({ row }: { row: ChangesRow }) {
  const { hostId, sessionId } = useFeedRowScope();
  const { review } = useApp();
  const navigation = useNavigation();
  if (row.cloud) return <CloudChanges row={row} />;
  return (
    <Pressable
      accessibilityRole="button"
      className="my-1 min-h-11 flex-row items-center gap-3 rounded-xl border border-border bg-card px-3"
      onPress={() => {
        review.selectSection(hostId, sessionId, `turn:${row.index + 1}`);
        navigation.navigate("ThreadReview", { environmentId: hostId, threadId: sessionId });
      }}
    >
      <AppText className="flex-1 font-t3-medium text-sm">
        {row.files === 1 ? "1 file changed" : `${row.files} files changed`}
      </AppText>
      <AppText className="text-sm text-foreground-muted">
        +{row.additions} −{row.deletions} ›
      </AppText>
    </Pressable>
  );
}
