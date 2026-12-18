import { dividerPredicate } from "@solus/client-core/conversation-notices";
import type { Activity } from "@solus/contracts/activity";
import { hostPathBaseName } from "@solus/contracts/host-path";
import type { ItemRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { useTranscriptItem } from "@solus-mobile/features/threads/use-transcript-items";
import { memo } from "react";
import { Pressable } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import { useFeedRowScope } from "./feed-row-scope";
import { MessageActivityRow } from "./message-activity-row";
import type { MessageRowEnvironment } from "./message-environment";

function actorName(activity: Activity): string {
  return activity.by.kind === "user"
    ? activity.by.user.displayName
    : activity.by.kind === "agent"
      ? activity.by.title || "Agent"
      : "Solus";
}

function activityLabel(activity: Activity): string {
  const actor = actorName(activity);
  const divider = dividerPredicate(activity);
  switch (activity.kind) {
    case "forked":
      return `${actor} ${divider} ${activity.sourceTitle || "another session"}`;
    case "moved_to_worktree":
      return `${actor} ${divider} ${activity.branch || hostPathBaseName(activity.path)}`;
    case "moved_to_folder":
      return `${actor} ${divider}${activity.chat ? "" : " " + hostPathBaseName(activity.path)}`;
    case "codebase_formed":
      return `${actor} ${divider} ${activity.name}`;
    case "plan_decided":
      return `${actor} ${divider || activity.decision} the plan`;
    case "permission_decided":
      return `${actor} ${activity.decision === "denied" ? "denied" : "approved"} ${activity.tool}`;
    case "question_answered":
      return `${actor} answered the question`;
    case "rate_limit_decided":
      return `${actor} chose to ${activity.action.replaceAll("_", " ")}`;
    case "queued_prompt_changed":
      return `${actor} ${activity.change} a queued prompt`;
    case "renamed":
      return `${actor} renamed this session to ${activity.title}`;
    case "shared":
      return `${actor} shared this session`;
    case "mentioned":
      return `${actor} mentioned a teammate`;
    case "task_changed":
      return `${actor} changed the issue`;
    default:
      return `${actor} ${divider || "updated this session"}`;
  }
}

export const NoticeRow = memo(function NoticeRow(props: {
  readonly row: ItemRow;
  readonly env: MessageRowEnvironment;
}) {
  const scope = useFeedRowScope();
  const item = useTranscriptItem(scope.items, props.row.itemId);
  if (!item) return null;
  if (item.kind === "activity" || item.kind === "fork") {
    const { activity } = item;
    const target =
      activity.kind === "forked"
        ? activity.sourceSessionId
        : activity.kind === "plan_decided"
          ? activity.newSessionId
          : undefined;
    const label = <AppText className="py-2 text-xs text-foreground-muted">{activityLabel(activity)}</AppText>;
    return target && props.env.onOpenSession ? (
      <Pressable
        accessibilityRole="link"
        className="min-h-11 justify-center"
        onPress={() => props.env.onOpenSession?.(target)}
      >
        {label}
      </Pressable>
    ) : (
      label
    );
  }
  if (item.kind !== "notice" && item.kind !== "user" && item.kind !== "assistant") return null;
  const error = item.kind === "notice" && item.tone === "error";
  const text = item.text.trim();
  return (
    <MessageActivityRow
      expansion={scope.feed.expansion}
      expansionKey={`notice:${props.row.itemId}`}
      icon={error ? { ios: "xmark", android: "close" } : { ios: "bolt", android: "bolt" }}
      iconColor={props.env.iconSubtleColor}
      label={text}
      bodyText={error}
      detail={text || null}
      isFailed={false}
      timestamp={item.timestamp}
    />
  );
});
