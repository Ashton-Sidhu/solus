import { hasMergeConflicts } from "@solus/client-core/pr-list-status";
import type { PullRequestRow } from "@solus-mobile/features/prs/lib/pull-request-list";
import { useGT, useMessages } from "gt-react-native";
import { memo, useCallback, useEffect, useState } from "react";
import { useViewabilityAmount } from "@legendapp/list/react-native";
import type { PrListStat } from "@solus/contracts/providers";
import { solus } from "../../runtime";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { MenuProps } from "../../components/ui/Menu.types";
import { cn } from "../../lib/cn";
import { RelativeTime } from "../../components/RelativeTime";
import {
  selectedThreadRowColors,
  THREAD_LIST_V2_SIDEBAR_ROW_STYLE,
  THREAD_LIST_V2_SIDEBAR_ROW_CONTAINER_STYLE,
} from "../threads/thread-list-v2-row-appearance";
import {
  PullRequestAvatar,
  PullRequestConflictBadge,
  PullRequestDiffStats,
} from "./PullRequestPresentation";
import { pullRequestLabelColor, pullRequestListDiffStatsLabel } from "./pullRequestList";
import { pullRequestListStatus, pullRequestStatus } from "./pullRequestStatus";

export function ListRowLabel(props: {
  readonly label: { readonly name: string; readonly color?: string | null };
  readonly textClassName: string;
}) {
  const color = pullRequestLabelColor(props.label.color);
  return (
    <View
      className="min-w-0 shrink flex-row items-center gap-1 rounded-md bg-subtle px-1.5 py-0.5"
      style={color ? { maxWidth: 160, backgroundColor: `${color}20` } : { maxWidth: 160 }}
    >
      {color ? (
        <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: color }} />
      ) : null}
      <Text className={cn("shrink text-2xs font-t3-medium", props.textClassName)} numberOfLines={1}>
        {props.label.name}
      </Text>
    </View>
  );
}

function RowDetails({ pr, textClassName }: {
  readonly pr: PullRequestRow["pr"];
  readonly textClassName: string;
}) {
  return (
    <>
      <PullRequestAvatar
        actor={pr.author ? { login: pr.author, avatarUrl: pr.authorAvatarUrl } : null}
        size={16}
      />
      {pr.labels.slice(0, 2).map((label) => (
        <ListRowLabel key={label.name} label={label} textClassName={textClassName} />
      ))}
      {pr.labels.length > 2 ? (
        <Text className={cn("shrink-0 text-2xs", textClassName)}>+{pr.labels.length - 2}</Text>
      ) : null}
    </>
  );
}

function rowColors(selected: boolean, sidebar: boolean) {
  if (selected) {
    return {
      foreground: selectedThreadRowColors.foregroundClassName,
      mutedForeground: selectedThreadRowColors.mutedForegroundClassName,
      tertiaryForeground: selectedThreadRowColors.mutedForegroundClassName,
      surface: "text-thread-selected",
    };
  }
  return {
    foreground: sidebar ? "text-drawer-foreground" : "text-foreground",
    mutedForeground: sidebar ? "text-drawer-foreground-muted" : "text-foreground-muted",
    tertiaryForeground: sidebar ? "text-drawer-foreground-muted" : "text-foreground-tertiary",
    surface: sidebar ? "text-drawer" : "text-screen",
  };
}

function useListStats(item: PullRequestRow, messages: ReturnType<typeof useMessages>) {
  const [visible, setVisible] = useState(false);
  useViewabilityAmount(useCallback((token) => setVisible(token.sizeVisible > 0), []));
  const [answer, setAnswer] = useState<{ item: PullRequestRow; stat: PrListStat }>();
  useEffect(() => {
    if (!visible || !item.pr.listSummary || answer?.item === item) return;
    let current = true;
    void solus.pullRequests.loadListStat(item.hostId, item.pr).then((stat) => {
      if (current && stat) setAnswer({ item, stat });
    });
    return () => { current = false; };
  }, [visible, item, answer]);
  const stats = item.pr.listSummary ? (answer?.item === item ? answer.stat : null) : item.pr;
  return {
    label: stats ? pullRequestListDiffStatsLabel(stats, messages) : null,
    counts: stats && (stats.additions || stats.deletions) ? stats : null,
  };
}

export const PullRequestListRow = memo(
  function PullRequestListRow(props: {
    readonly item: PullRequestRow;
    readonly onSelect: (item: PullRequestRow) => void;
    readonly selected: boolean;
    readonly sidebar: boolean;
    readonly showDetails: boolean;
    readonly busy: boolean;
    readonly getActions: (item: PullRequestRow) => MenuProps["actions"];
    readonly onAction: (item: PullRequestRow, action: string) => void;
  }) {
    const { item } = props;
    const { pr } = item;
    const repository = `${pr.baseRepo.owner}/${pr.baseRepo.repo}`;
    const { foreground, mutedForeground, tertiaryForeground, surface } = rowColors(props.selected, props.sidebar);
    const gt = useGT();
    const m = useMessages();
    const { label: statsLabel, counts } = useListStats(item, m);
    const status = pullRequestStatus({ state: pr.state, isDraft: pr.draft }, m);
    const readiness = pullRequestListStatus(pr, m);
    return (
      <View style={props.sidebar ? THREAD_LIST_V2_SIDEBAR_ROW_CONTAINER_STYLE : undefined}>
        <Menu
          shouldOpenOnLongPress
          title={`#${pr.number} · ${repository}`}
          actions={props.getActions(item)}
          onPressAction={({ nativeEvent }) => props.onAction(item, nativeEvent.event)}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: props.selected, busy: props.busy }}
            accessibilityLabel={[
              gt("Pull request {number}", { number: pr.number }),
              repository,
              pr.title,
              status.label,
              readiness !== status.label ? readiness : null,
              gt("by {author}", { author: pr.author || gt("unknown author") }),
              pr.labels.length ? pr.labels.map((label) => label.name).join(", ") : null,
              statsLabel,
            ]
              .filter((part) => part !== null)
              .join(", ")}
            accessibilityHint={gt("Double tap to open. Touch and hold for quick actions.")}
            onPress={() => props.onSelect(item)}
            disabled={props.busy}
            style={props.sidebar ? THREAD_LIST_V2_SIDEBAR_ROW_STYLE : undefined}
            className={cn(
              "flex-row gap-3 overflow-hidden",
              !props.sidebar && "px-4 active:bg-row-hover",
              props.sidebar && "bg-drawer",
              props.sidebar && !props.selected && "active:bg-thread-hover",
              props.selected && "bg-thread-selected",
              props.busy && "opacity-50",
            )}
          >
            <View className={cn("self-start", props.sidebar ? "pt-0.5" : "pt-2.5")}>
              <SymbolView name={status.icon} size={20} tintColorClassName={status.tint} />
              {hasMergeConflicts(pr) ? (
                <PullRequestConflictBadge surfaceClassName={surface} />
              ) : null}
            </View>
            <View
              className={cn(
                "min-w-0 flex-1 gap-1",
                !props.sidebar && "border-b border-border-subtle py-2.5",
              )}
            >
              <View className="flex-row items-center gap-1.5">
                <Text
                  className={cn("min-w-0 flex-1 text-base leading-5 font-t3-medium", foreground)}
                  numberOfLines={1}
                >
                  {pr.title}
                </Text>
                {counts ? (
                  <PullRequestDiffStats
                    additions={counts.additions}
                    deletions={counts.deletions}
                    compact
                  />
                ) : null}
              </View>
              <View className="min-h-5 flex-row items-center gap-2">
                <View className="min-w-0 flex-1 flex-row items-center gap-1.5 overflow-hidden">
                  <Text className={cn("shrink-0 text-xs tabular-nums", tertiaryForeground)} numberOfLines={1}>
                    #{pr.number}
                  </Text>
                  <Text className={cn("shrink text-xs", mutedForeground)} numberOfLines={1}>
                    {props.showDetails ? repository : pr.baseRepo.repo}
                  </Text>
                  {props.showDetails ? (
                    <RowDetails pr={pr} textClassName={mutedForeground} />
                  ) : null}
                </View>
                {readiness ? (
                  <Text className={cn("max-w-[55%] text-xs", mutedForeground)} numberOfLines={1}>
                    {readiness}
                  </Text>
                ) : null}
                <Text className={cn("shrink-0 text-2xs tabular-nums", tertiaryForeground)} numberOfLines={1}>
                  <RelativeTime timestamp={pr.updatedAt} />
                </Text>
              </View>
            </View>
          </Pressable>
        </Menu>
      </View>
    );
  },
  (previous, next) =>
    previous.item === next.item &&
    previous.selected === next.selected &&
    previous.sidebar === next.sidebar &&
    previous.showDetails === next.showDetails &&
    previous.busy === next.busy &&
    previous.onSelect === next.onSelect &&
    previous.onAction === next.onAction &&
    previous.getActions === next.getActions,
);
