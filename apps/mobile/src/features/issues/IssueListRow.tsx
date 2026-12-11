import type { IssueRow } from "@solus-mobile/features/issues/lib/issue-list";
import { useGT } from "gt-react-native";
import { memo } from "react";
import { Pressable, View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { ListRowLabel } from "../pull-requests/PullRequestListRow";
import { PullRequestAvatar } from "../pull-requests/PullRequestPresentation";
import {
  selectedThreadRowColors,
  THREAD_LIST_V2_SIDEBAR_ROW_CONTAINER_STYLE,
  THREAD_LIST_V2_SIDEBAR_ROW_STYLE,
} from "../threads/thread-list-v2-row-appearance";
import { issueActor, issueStatus } from "./issuePresentation";

export const IssueListRow = memo(function IssueListRow(props: {
  readonly item: IssueRow;
  readonly onSelect: (item: IssueRow) => void;
  readonly selected: boolean;
  readonly sidebar: boolean;
}) {
  const gt = useGT();
  const { task } = props.item;
  const foreground = props.selected
    ? selectedThreadRowColors.foregroundClassName
    : props.sidebar
      ? "text-drawer-foreground"
      : "text-foreground";
  const muted = props.selected
    ? selectedThreadRowColors.mutedForegroundClassName
    : props.sidebar
      ? "text-drawer-foreground-muted"
      : "text-foreground-muted";
  const status = issueStatus(task);
  const reference = task.reference ?? task.providerId;
  const commentCount = task.commentCount ?? 0;
  return (
    <View style={props.sidebar ? THREAD_LIST_V2_SIDEBAR_ROW_CONTAINER_STYLE : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: props.selected }}
        accessibilityLabel={[
          gt("Issue {key}", { key: reference }),
          task.title,
          status.label,
          gt("by {author}", { author: task.author?.login ?? gt("unknown author") }),
          task.labels.length ? task.labels.join(", ") : null,
          commentCount
            ? gt("{count, plural, one {{count} comment} other {{count} comments}}", {
                count: commentCount,
              })
            : null,
        ]
          .filter(Boolean)
          .join(", ")}
        onPress={() => props.onSelect(props.item)}
        style={props.sidebar ? THREAD_LIST_V2_SIDEBAR_ROW_STYLE : undefined}
        className={cn(
          "flex-row gap-3 overflow-hidden",
          !props.sidebar && "px-4 active:bg-row-hover",
          props.sidebar && "bg-drawer",
          props.sidebar && !props.selected && "active:bg-thread-hover",
          props.selected && "bg-thread-selected",
        )}
      >
        <View className={cn("self-start", props.sidebar ? "pt-0.5" : "pt-2.5")}>
          <SymbolView name={status.icon} size={20} tintColorClassName={status.tint} />
        </View>
        <View
          className={cn(
            "min-w-0 flex-1 gap-1",
            !props.sidebar && "border-b border-border-subtle py-2.5",
          )}
        >
          <View className="flex-row items-center gap-1.5">
            <PullRequestAvatar actor={issueActor(task.author)} size={16} />
            <Text className={cn("min-w-0 flex-1 text-xs", muted)} numberOfLines={1}>
              {reference}
            </Text>
            <Text className={cn("text-2xs tabular-nums", muted)}>
              <RelativeTime timestamp={new Date(task.updatedAt).toISOString()} />
            </Text>
          </View>
          <Text
            className={cn("text-base leading-5 font-t3-medium", foreground)}
            numberOfLines={2}
            ellipsizeMode="tail"
          >
            {task.title}
          </Text>
          {task.labels.length > 0 || commentCount > 0 ? (
            <View className="flex-row items-center gap-1.5">
              <View className="min-w-0 flex-1 flex-row items-center gap-1">
                {task.labels.slice(0, 2).map((name) => (
                  <ListRowLabel key={name} label={{ name, color: null }} textClassName={muted} />
                ))}
                {task.labels.length > 2 ? (
                  <Text className={cn("shrink-0 text-2xs", muted)}>+{task.labels.length - 2}</Text>
                ) : null}
              </View>
              {commentCount > 0 ? (
                <View className="shrink-0 flex-row items-center gap-1">
                  <SymbolView name="bubble.left" size={12} tintColorClassName="accent-icon-muted" />
                  <Text className={cn("text-2xs tabular-nums", muted)}>{commentCount}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </Pressable>
    </View>
  );
});
