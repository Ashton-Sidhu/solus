import { useNavigation } from "@react-navigation/native";
import { useApp, useListened } from "@solus-mobile/app/app-context";
import { useFeedOpen } from "@solus-mobile/features/conversation/feed/use-feed";
import type { ChangesRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { artifactChip } from "@solus/client-core/session-artifact-chips";
import { sessionTurnDiffText } from "@solus/client-core/session-cloud-read-text";
import type { SessionArtifact } from "@solus/contracts/session-artifacts";
import type { SessionPullRequestLink } from "@solus/contracts/session-pull-requests";
import { Pressable, ScrollView, View } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import { useOpenPullRequest } from "../../../native/useOpenPullRequest";
import { listedIssueParams } from "../../issues/issueParams";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import { LinkedPullRequestRow, linkedPullRequestKey } from "../LinkedPullRequestList";
import { DocumentCard } from "./WorkCards";
import { useFeedRowScope } from "./feed-row-scope";
import type { MessageRowEnvironment } from "./message-environment";

export function PullRequestCards({ links }: { links: readonly SessionPullRequestLink[] }) {
  const open = useOpenPullRequest();
  return (
    <View className="my-1 overflow-hidden rounded-xl border border-border bg-card">
      {links.map((link, index) => (
        <LinkedPullRequestRow
          key={linkedPullRequestKey(link)}
          link={link}
          separator={index < links.length - 1}
          actions={null}
          openPullRequest={open}
        />
      ))}
    </View>
  );
}

export function TurnLinks({
  artifacts,
  env,
}: {
  artifacts: readonly SessionArtifact[];
  env: MessageRowEnvironment;
}) {
  const { hostId } = useFeedRowScope();
  const selectDetail = useSelectWorkspaceDetail();
  const links = artifacts.flatMap((item) => (item.kind === "pull-request" ? [item.link] : []));
  return (
    <View className="gap-1 py-1">
      {links.length > 0 && <PullRequestCards links={links} />}
      {artifacts.map((item, index) => {
        if (item.kind === "pull-request") return null;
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
