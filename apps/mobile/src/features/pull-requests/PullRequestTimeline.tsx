import {
  parsePullRequestAnchor,
  pullRequestAnchorMatchesUrl,
} from "@solus-mobile/lib/shared/pullRequestAnchor";
import { PullRequestEntryRow } from "./PullRequestEntryRow";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import IconGitCommit from "@tabler/icons-react-native/IconGitCommit";
import type { PullRequestDetail } from "@solus-mobile/features/prs/pull-request-directory";
import { splitsSurrogatePair } from "@solus-mobile/lib/shared/assistantCitations";
import type { PrCommentActivityItem } from "@solus/contracts/providers";
import { StackActions, type NavigationProp } from "@react-navigation/native";
import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { parseMarkdownDocument } from "../../lib/markdownDocument";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { byTimestamp, relativeTime } from "../../lib/time";
import { PullRequestAvatar } from "./PullRequestPresentation";
import { PullRequestMarkdown } from "./PullRequestMarkdown";
import { pullRequestDescriptionContent } from "./pullRequestDescriptionContent";
import { discussionCommentCountLabel } from "./pullRequestDiffComments";
import type { PullRequestParams } from "./pullRequestRef";
import { m, type MessageResolver } from "../../i18n/messages";

const COLLAPSED_COMMENT_LENGTH = 1200;
const SHOWN_CACHE_LIMIT = 400;
const shownComments = new Map<string, boolean>();

function collapsedTimelineCommentMarkdown(body: string) {
  return body.slice(
    0,
    splitsSurrogatePair(body, COLLAPSED_COMMENT_LENGTH)
      ? COLLAPSED_COMMENT_LENGTH - 1
      : COLLAPSED_COMMENT_LENGTH,
  );
}

function hasShownContent(body: string) {
  const cached = shownComments.get(body);
  if (cached !== undefined) return cached;
  const content = pullRequestDescriptionContent(parseMarkdownDocument(body), [], m);
  const shown = content.preview.trim().length > 0 || content.attachments.length > 0;
  if (shownComments.size >= SHOWN_CACHE_LIMIT)
    shownComments.delete(shownComments.keys().next().value!);
  shownComments.set(body, shown);
  return shown;
}

function TimelineEvent(props: {
  icon: AppSymbolName | "commit";
  tone?: "success" | "danger";
  children: ReactNode;
}) {
  const { themeVariables: colors } = useAppearancePreferences();
  return (
    <PullRequestEntryRow
      leading={
        <>
          <View className="absolute top-0 bottom-0 w-px bg-border-subtle" />
          <View className="size-8 items-center justify-center rounded-full border border-border-subtle bg-grouped-card">
            {props.icon === "commit" ? (
              <View style={{ transform: [{ rotate: "90deg" }] }}>
                <IconGitCommit
                  size={17}
                  color={colors["--color-foreground-muted"] ?? "#838383"}
                  strokeWidth={1.8}
                />
              </View>
            ) : (
              <SymbolView
                name={props.icon}
                size={15}
                tintColorClassName={
                  props.tone === "success"
                    ? "accent-adaptive-emerald-600-400"
                    : props.tone === "danger"
                      ? "accent-danger-foreground"
                      : "accent-icon-muted"
                }
              />
            )}
          </View>
        </>
      }
    >
      <View className="gap-2 pt-1 pb-6">{props.children}</View>
    </PullRequestEntryRow>
  );
}

function timelineVerdict(comment: PrCommentActivityItem, resolve: MessageResolver) {
  if (comment.reviewState === "APPROVED") {
    return { icon: "checkmark", tone: "success", label: resolve(msg("approved")) } as const;
  }
  if (comment.reviewState === "CHANGES_REQUESTED") {
    return { icon: "doc.text", tone: "danger", label: resolve(msg("requested changes")) } as const;
  }
  if (comment.reviewState === "DISMISSED") {
    switch (comment.previousReviewState) {
      case "APPROVED":
        return { icon: "checkmark", label: resolve(msg("previously approved · Dismissed")) } as const;
      case "CHANGES_REQUESTED":
        return { icon: "doc.text", label: resolve(msg("previously requested changes · Dismissed")) } as const;
      case "COMMENTED":
        return { icon: "text.bubble", label: resolve(msg("previously commented · Dismissed")) } as const;
      default:
        return { icon: "text.bubble", label: resolve(msg("reviewed · Dismissed")) } as const;
    }
  }
  return { icon: "text.bubble", label: resolve(msg("commented")) } as const;
}

function TimelineComment({
  comment,
  params,
}: {
  comment: PrCommentActivityItem;
  params: PullRequestParams;
}) {
  const target = parsePullRequestAnchor(params.navigationUrl);
  const linked =
    target?.kind === "timeline" && pullRequestAnchorMatchesUrl(target.anchor, comment.url);
  const [expanded, setExpanded] = useState(linked);
  const gt = useGT();
  const messages = useMessages();
  const { themeVariables: colors } = useAppearancePreferences();
  const long = comment.body.length > 450 || comment.body.split("\n").length > 8;
  const verdict = timelineVerdict(comment, messages);
  const author = { login: comment.author, avatarUrl: comment.authorAvatarUrl ?? null };
  return (
    <TimelineEvent icon={verdict.icon} tone={verdict.tone}>
      <View accessible accessibilityRole="header" className="flex-row items-center gap-2">
        <PullRequestAvatar actor={author} size={22} />
        <View className="min-w-0 flex-1">
          <Text className="text-sm">
            <Text className="font-t3-medium">{comment.author || gt("Unknown author")}</Text>
            <Text className="text-foreground-muted"> {verdict.label}</Text>
          </Text>
        </View>
        <Text className="text-2xs text-foreground-tertiary">
          {relativeTime(comment.createdAt, undefined, messages)}
        </Text>
      </View>
      {hasShownContent(comment.body) ? (
        <View
          className={
            linked
              ? "gap-2 overflow-hidden rounded-2xl border border-primary bg-primary/10 p-3"
              : "gap-2 overflow-hidden rounded-2xl bg-grouped-card p-3"
          }
        >
          <View style={long && !expanded ? { maxHeight: 240, overflow: "hidden" } : undefined}>
            <PullRequestMarkdown
              markdown={
                long && !expanded ? collapsedTimelineCommentMarkdown(comment.body) : comment.body
              }
              imageGroupMarkdown={comment.body}
            />
          </View>
          {long && !expanded ? (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { top: undefined, bottom: 0, left: 0, right: 0, height: 80, zIndex: 1 },
              ]}
            >
              <Svg width="100%" height={80}>
                <Defs>
                  <LinearGradient
                    id="comment-fade"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="80"
                    gradientUnits="userSpaceOnUse"
                  >
                    <Stop offset="0" stopColor={colors["--color-grouped-card"]} stopOpacity={0} />
                    <Stop
                      offset="0.5"
                      stopColor={colors["--color-grouped-card"]}
                      stopOpacity={0.94}
                    />
                    <Stop
                      offset="0.72"
                      stopColor={colors["--color-grouped-card"]}
                      stopOpacity={1}
                    />
                    <Stop offset="1" stopColor={colors["--color-grouped-card"]} stopOpacity={1} />
                  </LinearGradient>
                </Defs>
                <Rect width="100%" height="100%" fill="url(#comment-fade)" />
              </Svg>
              <View
                style={{
                  position: "absolute",
                  bottom: 0,
                  left: 0,
                  right: 0,
                  height: 22,
                  backgroundColor: colors["--color-grouped-card"],
                }}
              />
            </View>
          ) : null}
          {long ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              onPress={() => setExpanded(!expanded)}
              hitSlop={8}
              style={
                !expanded
                  ? { position: "absolute", bottom: 2, left: 12, right: 12, height: 44, zIndex: 2 }
                  : undefined
              }
              className="flex-row items-center justify-center gap-1 py-2 active:opacity-70"
            >
              <Text className="text-xs font-t3-medium text-foreground">
                {expanded ? gt("Show less") : gt("Show more")}
              </Text>
              <SymbolView
                name={expanded ? "chevron.up" : "chevron.down"}
                size={10}
                tintColorClassName="accent-foreground"
              />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </TimelineEvent>
  );
}

export function pullRequestTimelineRows(
  detail: PullRequestDetail,
  params: PullRequestParams,
  navigation: Pick<NavigationProp<ReactNavigation.RootParamList>, "navigate" | "dispatch">,
  newestFirst: boolean,
  resolve: MessageResolver,
) {
  const linkTarget = parsePullRequestAnchor(params.navigationUrl);
  const events = [
    ...detail.comments
      .filter((item): item is PrCommentActivityItem => item.kind !== "label")
      .map((comment) => ({
        key: `comment:${comment.id}`,
        date: comment.createdAt,
        content: (
          <TimelineComment
            key={
              linkTarget?.kind === "timeline" &&
              pullRequestAnchorMatchesUrl(linkTarget.anchor, comment.url)
                ? `${comment.id}:${params.navigationId ?? params.navigationUrl}`
                : comment.id
            }
            comment={comment}
            params={params}
          />
        ),
      })),
    ...detail.threads.map((thread) => ({
      key: `discussion:${thread.id}`,
      date: thread.comments[0]?.createdAt ?? "",
      content: (
        <TimelineEvent icon="text.bubble" tone={thread.isResolved ? "success" : undefined}>
          <View accessible accessibilityRole="header" className="flex-row items-center gap-2">
            <PullRequestAvatar
              actor={
                thread.comments[0]
                  ? {
                      login: thread.comments[0].author,
                      avatarUrl: thread.comments[0].authorAvatarUrl ?? null,
                    }
                  : null
              }
              size={22}
            />
            <Text className="flex-1 text-sm">
              <T>
                <Text className="font-t3-medium">
                  <Var>{thread.comments[0]?.author || resolve(msg("Unknown author"))}</Var>
                </Text>
                <Text className="text-foreground-muted"> started a discussion</Text>
              </T>
            </Text>
            {thread.comments[0] ? (
              <Text className="text-2xs text-foreground-tertiary">
                {relativeTime(thread.comments[0].createdAt, undefined, resolve)}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              thread.isResolved
                ? resolve(msg("Open resolved discussion in {path}", { path: thread.filePath }))
                : resolve(msg("Open unresolved discussion in {path}", { path: thread.filePath }))
            }
            onPress={() =>
              navigation.navigate("PullRequestDiscussion", { ...params, discussionId: thread.id })
            }
            className="gap-2 rounded-2xl bg-grouped-card p-3 active:opacity-70"
          >
            <View className="flex-row items-center gap-2">
              <SymbolView name="doc.text" size={14} tintColorClassName="accent-icon-muted" />
              <Text className="flex-1 font-mono text-xs" numberOfLines={2}>
                {thread.filePath}
                {thread.line ? `:${thread.line}` : ""}
              </Text>
              <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
            </View>
            <Text className="text-xs text-foreground-muted">
              {thread.isResolved
                ? resolve(msg("Resolved", { $context: "review thread state" }))
                : resolve(msg("Unresolved", { $context: "review thread state" }))}
              {thread.isOutdated
                ? ` · ${resolve(msg("Outdated", { $context: "review thread state" }))}`
                : ""}{" "}
              ·{" "}
              {discussionCommentCountLabel(thread.comments.length, resolve)}
            </Text>
          </Pressable>
        </TimelineEvent>
      ),
    })),
    ...detail.overview.commits.map((commit) => ({
      key: `commit:${commit.sha}`,
      date: commit.committedAt,
      content: (
        <TimelineEvent icon="commit">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={resolve(
              msg("View commit {sha}, {headline}", {
                sha: commit.sha.slice(0, 7),
                headline: commit.message,
              }),
            )}
            onPress={() =>
              navigation.dispatch(
                StackActions.push("PullRequestFile", { ...params, commit: commit.sha, path: "" }),
              )
            }
            className="flex-row items-center gap-2 active:opacity-70"
          >
            <PullRequestAvatar actor={{ login: commit.author, avatarUrl: null }} size={22} />
            <Text className="min-w-0 flex-1 text-sm" numberOfLines={1}>
              {commit.message}
            </Text>
            <Text className="font-mono text-2xs text-foreground-muted">
              {commit.sha.slice(0, 7)}
            </Text>
          </Pressable>
        </TimelineEvent>
      ),
    })),
  ].sort(byTimestamp(newestFirst));
  return events;
}
