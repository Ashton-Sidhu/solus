import type { ThreadRowProviderInstance } from "./thread-provider-instance";
import {
  THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME,
  THREAD_LIST_V2_ROW_DIVIDERS,
  selectedThreadRowColors,
  getThreadListV2RowAppearance,
} from "./thread-list-v2-row-appearance";
import { RowPressable } from "../../components/ui/RowPressable";
import { useListened } from "@solus-mobile/app/app-context";
import type { SessionListPendingItem } from "@solus-mobile/features/sessions/session-list-layout";
import { hostPathBaseName, isAbsoluteHostPath } from "@solus/contracts/host-path";
import type { DotMarkName } from "@solus/client-core/dot-marks";
import {
  resolveSidebarRowLines,
  type SidebarRowLayout,
  type SidebarRowToken,
} from "@solus-mobile/lib/client/threadRowLayout";
import type { MenuAction } from "@react-native-menu/menu";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { memo, useCallback, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { Platform, Pressable, useWindowDimensions, View, type TextLayoutEvent } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { DotMatrix } from "../../components/ui/DotMatrix";
import type { SessionGroupStatus } from "@solus/client-core/session-groups";
import { DOT_MARK_LABEL, GROUP_GLYPHS, type StateGlyph } from "./state-marks";
import { GroupStatusGlyph, StateMarkDuration } from "./StateMark";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { ProviderInstanceIcon } from "../../components/ProviderIcon";
import { cn } from "../../lib/cn";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import {
  pendingDraftBranchNeedsRefs,
  resolvePendingDraftBranch,
  usePendingDraftTitle,
  type PendingDraftTask,
} from "../home/pending-draft-tasks";
import { useComposerDraftField } from "./composer-drafts";
import { useCheckoutBranchList } from "./git/CheckoutGit";
import { useSwipeRowDormant } from "../home/swipe-row-activation";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { hostRows } from "../layout/workspace/host-stores";
import {
  threadListV2ShowMoreAccessibilityLabel,
  dotMarkShowsElapsedTime,
} from "./threadListV2";
import { useSessionListRowScope } from "./session-list-row-scope";
import type { SessionPullRequestMark } from "./session-pull-requests";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";

export function PullRequestBadge(props: { readonly mutedIcon: string } & (
  | { readonly pr: ThreadRowPullRequest }
  | { readonly count: number; readonly textClassName: string }
)) {
  const pr = "pr" in props ? props.pr : null;
  return (
    <>
      <SymbolView
        name={
          pr?.kind === "stack"
            ? PullRequestGlyph.stack
            : !pr || pr.state === null
              ? PullRequestGlyph.pullRequest
              : pullRequestStatus({ state: pr.state, isDraft: pr.isDraft }).icon
        }
        size={12}
        tintColorClassName={
          !pr || pr.state === null || pr.isDraft
            ? props.mutedIcon
            : pr.state === "open"
              ? "accent-adaptive-emerald-600-400"
              : pr.state === "closed"
                ? "accent-adaptive-rose-600-400"
                : "accent-adaptive-violet-600-400"
        }
      />
      <Text
        accessibilityLabel={pr?.accessibilityLabel}
        className={cn("font-mono text-xs", "pr" in props ? props.pr.textClassName : props.textClassName)}
      >
        {"pr" in props ? props.pr.label : props.count}
      </Text>
    </>
  );
}

function ThreadListV2Section(props: {
  readonly hiddenStatus?: SessionGroupStatus | null;
  readonly prCount?: number;
  readonly label: string;
  readonly pane?: "screen" | "sidebar";
  readonly tone?: "default" | "snoozed";
  readonly disclosure?: {
    readonly expanded: boolean;
    readonly disabled?: boolean;
    readonly onToggle: () => void;
    readonly accessibilityLabel: string;
    readonly accessibilityHint: string;
  };
}) {
  const snoozed = props.tone === "snoozed";
  const sidebarPane = props.pane === "sidebar";
  const className = cn(
    "mb-1.5 mt-4 flex-row items-center gap-2.5",
    props.pane === "sidebar" ? "px-3" : "px-5",
  );
  const content = (
    <>
      <Text
        className={cn(
          "text-xs font-t3-medium",
          sidebarPane
            ? "text-drawer-foreground-muted"
            : snoozed
              ? "text-foreground-secondary"
              : "text-foreground-tertiary",
        )}
      >
        {props.label}
      </Text>
      <View
        className={cn(
          "h-px flex-1",
          snoozed ? "bg-primary/20" : sidebarPane ? "bg-drawer-border" : "bg-border",
        )}
      />
      {props.prCount ? (
        <View className="flex-row items-center gap-1">
          <PullRequestBadge
            count={props.prCount}
            mutedIcon={sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"}
            textClassName={sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-tertiary"}
          />
        </View>
      ) : null}
      {props.hiddenStatus && (
        <GroupStatusGlyph glyph={GROUP_GLYPHS[props.hiddenStatus]} />
      )}
      {props.disclosure ? (
        <SymbolView
          name="chevron.down"
          size={10}
          tintColorClassName={
            sidebarPane
              ? "accent-drawer-foreground-muted"
              : snoozed
                ? "accent-icon-muted"
                : "accent-foreground-muted"
          }
          type="monochrome"
          style={{ transform: [{ rotate: props.disclosure.expanded ? "180deg" : "0deg" }] }}
        />
      ) : null}
    </>
  );

  return props.disclosure ? (
    <Pressable
      accessibilityHint={props.disclosure.accessibilityHint}
      accessibilityLabel={props.disclosure.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{
        disabled: props.disclosure.disabled,
        expanded: props.disclosure.expanded,
      }}
      className={className}
      disabled={props.disclosure.disabled}
      onPress={props.disclosure.onToggle}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      {content}
    </Pressable>
  ) : (
    <View className={className}>{content}</View>
  );
}

const ThreadListV2SectionDivider = memo(function ThreadListV2SectionDivider(props: {
  readonly label: string;
  readonly pane?: "screen" | "sidebar";
}) {
  return <ThreadListV2Section {...props} />;
});

type ThreadListV2ShelfHeaderProps = {
  readonly hiddenStatus: SessionGroupStatus | null;
  readonly prCount: number;
  readonly count: number;
  readonly disabled?: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly pane?: "screen" | "sidebar";
};

const SHELF_COPY = {
  working: {
    label: msg("Working", { $context: "thread list section" }),
    count: msg("{count, plural, one {{count} working thread} other {{count} working threads}}"),
    collapse: msg("Collapses the working threads."),
    expand: msg("Expands the working threads."),
  },
  snoozed: {
    label: msg("Snoozed", { $context: "thread list section" }),
    count: msg("{count, plural, one {{count} snoozed thread} other {{count} snoozed threads}}"),
    collapse: msg("Collapses the snoozed threads."),
    expand: msg("Expands the snoozed threads."),
  },
  settled: {
    label: msg("Settled", { $context: "thread list section" }),
    count: msg("{count, plural, one {{count} settled thread} other {{count} settled threads}}"),
    collapse: msg("Collapses the settled threads."),
    expand: msg("Expands the settled threads."),
  },
} as const;

export const ThreadListV2ShelfHeader = memo(function ThreadListV2ShelfHeader(
  props: ThreadListV2ShelfHeaderProps & { readonly kind: keyof typeof SHELF_COPY },
) {
  const gt = useGT();
  const m = useMessages();
  const copy = SHELF_COPY[props.kind];
  const label = m(copy.label);
  const countLabel = m(copy.count, { count: props.count });
  const count = props.hiddenStatus ? [countLabel, m(GROUP_GLYPHS[props.hiddenStatus].label)].join(", ") : countLabel;
  return (
    <ThreadListV2Section
      prCount={props.prCount}
      hiddenStatus={props.hiddenStatus}
      label={props.expanded || props.hiddenStatus ? label : gt("{label} ({count})", { label, count: props.count })}
      pane={props.pane}
      tone={props.kind === "snoozed" ? "snoozed" : "default"}
      disclosure={{
        expanded: props.expanded,
        disabled: props.disabled,
        onToggle: props.onToggle,
        accessibilityLabel: props.prCount
          ? gt("{count}, {linked, plural, one {{linked} session with a pull request} other {{linked} sessions with a pull request}}", { count, linked: props.prCount })
          : count,
        accessibilityHint: m(props.expanded ? copy.collapse : copy.expand),
      }}
    />
  );
});

export const ThreadListV2ShowMoreRow = memo(function ThreadListV2ShowMoreRow(props: {
  readonly pane?: "screen" | "sidebar";
  readonly hiddenCount: number;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const label = gt(
    "{count, plural, one {Show more ({count} settled hidden)} other {Show more ({count} settled hidden)}}",
    { count: props.hiddenCount },
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={threadListV2ShowMoreAccessibilityLabel(props.hiddenCount, messages)}
      onPress={props.onPress}
      className="mx-4 mt-2 items-center rounded-lg border border-dashed border-border py-2.5"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Text
        className={
          props.pane === "sidebar"
            ? "text-xs font-t3-medium text-drawer-foreground-muted"
            : "text-xs font-t3-medium text-foreground-muted"
        }
      >
        {label}
      </Text>
    </Pressable>
  );
});

const DRAFT_TASK_MENU_ACTIONS: MenuAction[] = [
  {
    id: "delete",
    title: msg("Discard", { $context: "verb, thread action" }),
    image: "trash",
    attributes: { destructive: true },
  },
];

export function useHostRow(hostId: string) {
  return useListened(hostRows.changes, () => hostRows.row(hostId));
}

export function machineOf(kind: string | undefined) {
  return kind === "cloud" ? ("cloud" as const) : undefined;
}

export const ThreadListV2PendingRow = memo(function ThreadListV2PendingRow(props: {
  readonly item: SessionListPendingItem;
  readonly pendingTask: PendingDraftTask;
}) {
  const { pendingTask } = props;
  const scope = useSessionListRowScope();
  const { onSelectPendingTask, onDeletePendingTask } = scope;
  const hostId = pendingTask.hostId;
  const hostRow = useHostRow(hostId);
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const titleTypography = useScaledTextRole("body");
  const metadataTypography = useScaledTextRole("label");
  const projectIconSize = titleTypography.fontSize * 1.25 * fontScale;
  const machineIconSize = metadataTypography.fontSize * fontScale;
  const [androidTitleLineHeight, setTitleLineHeight] = useState(
    titleTypography.lineHeight * fontScale,
  );
  const titleLineHeight =
    Platform.OS === "android" ? androidTitleLineHeight : titleTypography.lineHeight * fontScale;
  const dormant = useSwipeRowDormant(props.item.key);
  const theme = useUniwindTheme();
  const sidebarPane = scope.pane === "sidebar";
  const selected = props.item.isSelected;
  const rowAppearance = getThreadListV2RowAppearance(theme, sidebarPane, selected);
  const gt = useGT();
  const m = useMessages();
  const title = usePendingDraftTitle(pendingTask.draftKey, m);
  const workspaceSelection = useComposerDraftField(pendingTask.draftKey, "workspaceSelection");
  const deleteLabel = gt("Discard", { $context: "verb, thread action" });
  const handleDelete = useCallback(
    () => onDeletePendingTask(pendingTask),
    [onDeletePendingTask, pendingTask],
  );
  const deleteAction = useMemo(
    () => ({
      accessibilityLabel: gt("Discard {title}", { title }),
      destructive: true,
      icon: "trash" as const,
      label: deleteLabel,
      onPress: handleDelete,
    }),
    [deleteLabel, gt, handleDelete, title],
  );
  const folderPath = pendingTask.folderPath;
  const folder = isAbsoluteHostPath(folderPath)
    ? { title: hostPathBaseName(folderPath) || folderPath, path: folderPath }
    : null;
  const draftBranchRefs = useCheckoutBranchList(
    hostId,
    folder && pendingDraftBranchNeedsRefs(workspaceSelection, folderPath) ? folder.path : null,
  );
  const branch = resolvePendingDraftBranch({
    workspaceSelection,
    folderPath,
    isGitRepo: draftBranchRefs.data?.isRepo ?? true,
    branches: draftBranchRefs.data?.refs ?? [],
  });
  const hostLabel = hostRow?.label ?? null;
  const hostMachine = machineOf(hostRow?.kind);

  const handleMenuAction = useCallback(
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      if (nativeEvent.event === "delete") onDeletePendingTask(pendingTask);
    },
    [onDeletePendingTask, pendingTask],
  );

  const titleTextInset = folder ? projectIconSize + 8 : 0;
  const rowContent = (
    <>
      <View className="flex-row items-start gap-2">
        {folder ? (
          <View className="justify-center" style={{ height: titleLineHeight }}>
            <ProjectFavicon
              environmentId={hostId}
              size={projectIconSize}
              projectTitle={folder.title}
              workspaceRoot={folder.path}
            />
          </View>
        ) : null}
        <Text
          className={cn(
            "flex-1 text-base font-t3-medium",
            selected
              ? selectedThreadRowColors.foregroundClassName
              : rowAppearance.foregroundClassName,
          )}
          numberOfLines={2}
          onTextLayout={
            Platform.OS === "android"
              ? ({ nativeEvent }) => {
                  const firstLine = nativeEvent.lines[0];
                  if (firstLine && Math.abs(firstLine.height - titleLineHeight) > 0.5) {
                    setTitleLineHeight(firstLine.height);
                  }
                }
              : undefined
          }
        >
          {title}
        </Text>
        <View className="flex-row items-center gap-1" style={{ minHeight: titleLineHeight }}>
          <SymbolView
            name="square.and.pencil"
            size={13}
            tintColorClassName={
              selected
                ? selectedThreadRowColors.iconTintClassName
                : "accent-adaptive-amber-700-300"
            }
            type="monochrome"
            weight="semibold"
          />
          <Text
            className={cn(
              "text-xs font-t3-bold",
              selected
                ? selectedThreadRowColors.foregroundClassName
                : "text-adaptive-amber-700-300",
            )}
          >
            <T>Draft</T>
          </Text>
        </View>
      </View>
      {branch || hostLabel ? (
        <View className="mt-1 flex-row items-center gap-1" style={{ paddingLeft: titleTextInset }}>
          {hostLabel && hostMachine ? (
            <EnvironmentMachineSymbol
              kind={hostMachine}
              size={machineIconSize}
              tintColorClassName={
                selected
                  ? selectedThreadRowColors.mutedIconTintClassName
                  : rowAppearance.tertiaryIconTintClassName
              }
            />
          ) : null}
          <Text
            className={cn(
              "shrink text-xs text-foreground-muted",
              selected
                ? selectedThreadRowColors.mutedForegroundClassName
                : rowAppearance.mutedForegroundClassName,
            )}
            numberOfLines={1}
          >
            {branch ? (
              <Text
                className={cn(
                  "font-mono text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.mutedForegroundClassName,
                )}
              >
                {branch}
              </Text>
            ) : null}
            {branch && hostLabel ? "  ·  " : null}
            {hostLabel ? (
              <Text
                className={cn(
                  "text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                )}
              >
                {hostLabel}
              </Text>
            ) : null}
          </Text>
        </View>
      ) : null}
    </>
  );

  return (
    <>
      {props.item.hasLeadingDivider ? (
        <ThreadListV2SectionDivider
          label={gt("Unsent", { $context: "section of tasks not yet sent" })}
          pane={scope.pane}
        />
      ) : null}
      <ThreadSwipeable
        dormant={dormant}
        threadKey={pendingTask.key}
        backgroundColor={rowAppearance.swipeBackgroundColor}
        containerStyle={rowAppearance.swipeContainerStyle}
        enableTrackpadSwipe
        fullSwipeAction="primary"
        fullSwipeWidth={scope.fullSwipeWidth ?? windowWidth - 32}
        listAnimatesLayout
        onDelete={handleDelete}
        onSwipeableClose={scope.onSwipeableClose}
        onSwipeableWillOpen={scope.onSwipeableWillOpen}
        primaryAction={deleteAction}
        secondaryAction={null}
        resetKey={pendingTask.key}
        simultaneousWith={scope.simultaneousSwipeGesture}
        threadTitle={title}
      >
        {() => (
          <Menu
            actions={DRAFT_TASK_MENU_ACTIONS.map((action) => ({
              ...action,
              title: m(action.title),
            }))}
            onPressAction={handleMenuAction}
            shouldOpenOnLongPress
          >
            <RowPressable
              accessibilityHint={gt("Opens the draft in the new task composer. Swipe left to discard.")}
              accessibilityLabel={title}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              key={pendingTask.key}
              className={rowAppearance.className}
              interactionClassName={rowAppearance.interactionClassName}
              interactionOpacity={rowAppearance.interactionOpacity}
              onPress={() => onSelectPendingTask(pendingTask)}
              style={rowAppearance.cardStyle}
            >
              {sidebarPane ? (
                rowContent
              ) : (
                <View>
                  <View className={THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME}>{rowContent}</View>
                  {THREAD_LIST_V2_ROW_DIVIDERS && props.item.hasTrailingDivider ? (
                    <View className="ml-5 h-px bg-border-subtle" />
                  ) : null}
                </View>
              )}
            </RowPressable>
          </Menu>
        )}
      </ThreadSwipeable>
    </>
  );
});

export type ThreadRowStatusValue =
  | { readonly kind: "woke"; readonly onDismiss: () => void }
  | {
      readonly kind: "dot";
      readonly mark: DotMarkName;
      readonly goalLabel: string | null;
      readonly startedAt: string | null;
    }
  | { readonly kind: "glyph"; readonly glyph: StateGlyph };

export function ThreadRowStatus(props: {
  readonly inSessionGroup?: boolean;
  readonly environmentId: string;
  readonly selected: boolean;
  readonly value: ThreadRowStatusValue;
}) {
  const gt = useGT();
  const m = useMessages();
  const { selected, value } = props;
  if (value.kind === "woke") {
    return (
      <Pressable
        className="-m-2.5 flex-row items-center gap-1 p-2.5"
        accessibilityRole="button"
        accessibilityLabel={gt("Dismiss reminder")}
        onPress={value.onDismiss}
        onLongPress={() => undefined}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <SymbolView
          name="alarm"
          size={13}
          tintColorClassName={
            selected ? selectedThreadRowColors.iconTintClassName : "accent-primary"
          }
          type="monochrome"
          weight="semibold"
        />
        <Text
          className={cn(
            "text-xs font-t3-bold",
            selected ? selectedThreadRowColors.foregroundClassName : "text-primary",
          )}
        >
          {gt("Woke", { $context: "thread came back from snooze" })}
        </Text>
      </Pressable>
    );
  }
  if (value.kind === "dot") {
    const showsTime = dotMarkShowsElapsedTime(value.mark);
    if (props.inSessionGroup && (!showsTime || !value.startedAt)) {
      return (
        <Text className="max-w-28 shrink text-xs text-foreground-muted" numberOfLines={1}>
          {m(DOT_MARK_LABEL[value.mark])}
        </Text>
      );
    }
    return (
      <View className="flex-row items-center gap-2">
        {value.goalLabel !== null || showsTime ? (
          <Text
            className={cn(
              "text-xs font-t3-bold",
              selected ? selectedThreadRowColors.foregroundClassName : "text-adaptive-slate-600-400",
            )}
          >
            {value.goalLabel}
            {showsTime ? (
              <StateMarkDuration
                environmentId={props.environmentId}
                startedAt={value.startedAt}
                leadingSpace={value.goalLabel !== null}
              />
            ) : null}
          </Text>
        ) : null}
        {!props.inSessionGroup && (
          <DotMatrix
            mark={value.mark}
            dotClassName={
              selected
                ? "bg-thread-selected-foreground"
                : value.mark === "offline"
                  ? "bg-foreground-muted"
                  : "bg-adaptive-slate-600-400"
            }
          />
        )}
      </View>
    );
  }
  const { glyph } = value;
  const useSelectionColor = selected && !glyph.glyphOnly && !glyph.keepColorOnSelection;
  return (
    <View className="flex-row items-center gap-1">
      <SymbolView
        name={glyph.icon}
        size={13}
        tintColorClassName={useSelectionColor ? selectedThreadRowColors.iconTintClassName : glyph.iconTintClassName}
        type="monochrome"
        weight="bold"
      />
      {glyph.glyphOnly ? null : (
        <Text
          className={cn(
            "text-xs font-t3-bold",
            useSelectionColor ? selectedThreadRowColors.foregroundClassName : glyph.className,
          )}
        >
          {m(glyph.label)}
        </Text>
      )}
    </View>
  );
}

export type ThreadRowMetrics = ReturnType<typeof useThreadRowMetrics>;

export function useThreadRowMetrics() {
  const { fontScale } = useWindowDimensions();
  const titleTypography = useScaledTextRole("body");
  const metadataTypography = useScaledTextRole("label");
  const [androidTitleLineHeight, setTitleLineHeight] = useState(
    titleTypography.lineHeight * fontScale,
  );
  const titleLineHeight =
    Platform.OS === "android" ? androidTitleLineHeight : titleTypography.lineHeight * fontScale;
  return {
    titleLineHeight,
    metadataLineHeight: metadataTypography.lineHeight * fontScale,
    projectIconSize: titleTypography.fontSize * 1.25 * fontScale,
    machineIconSize: metadataTypography.fontSize * fontScale,
    onTitleTextLayout:
      Platform.OS === "android"
        ? ({ nativeEvent }: TextLayoutEvent) => {
            const firstLine = nativeEvent.lines[0];
            if (firstLine && Math.abs(firstLine.height - titleLineHeight) > 0.5) {
              setTitleLineHeight(firstLine.height);
            }
          }
        : undefined,
  };
}

export type ThreadRowPullRequest = Pick<
  SessionPullRequestMark,
  "state" | "isDraft" | "label" | "accessibilityLabel" | "textClassName"
> & { readonly kind: "pull-request" | "stack" };

export interface ThreadRowItemContent {
  readonly environmentId: string;
  readonly title: string;
  readonly titleClassName: string;
  readonly project:
    | (Pick<
        ComponentProps<typeof ProjectFavicon>,
        "faviconPath" | "projectIcon" | "workspaceRoot" | "project"
      > & {
        readonly title: string;
      })
    | null;
  readonly branch: string | null;
  readonly issues: ReadonlyArray<{ readonly displayKey: string }> | undefined;
  readonly pr: ThreadRowPullRequest | null;
  readonly pullRequestAction?: { readonly label: string; readonly onPress: () => void } | null;
  readonly environmentLabel: string | null;
  readonly environmentMachine?: ComponentProps<typeof EnvironmentMachineSymbol>["kind"] | undefined;
  readonly agents: {
    readonly instance: ThreadRowProviderInstance;
    readonly iconUrl: string | null | undefined;
    readonly nameLabel: string | null;
  } | null;
  readonly subagents: number;
  readonly timeLabel: string;
  readonly metrics: ThreadRowMetrics;
  readonly tone: {
    readonly text: string;
    readonly icon: string;
    readonly mutedIcon: string;
    readonly time: string;
    readonly providerSurfaceColor: string | undefined;
  };
}

export function threadRowItemNode(
  token: SidebarRowToken,
  content: ThreadRowItemContent,
): ReactNode {
  const { metrics, tone, project, pr, agents } = content;
  switch (token.id) {
    case "title":
      return (
        <Text
          className={content.titleClassName}
          numberOfLines={token.form === "truncate" ? 1 : 2}
          onTextLayout={metrics.onTitleTextLayout}
        >
          {content.title}
        </Text>
      );
    case "projectIcon":
      return project ? (
        <View className="justify-center" style={{ height: metrics.titleLineHeight }}>
          <ProjectFavicon
            environmentId={content.environmentId}
            faviconPath={project.faviconPath}
            projectIcon={project.projectIcon}
            project={project.project}
            size={metrics.projectIconSize}
            projectTitle={project.title}
            workspaceRoot={project.workspaceRoot}
          />
        </View>
      ) : null;
    case "projectName":
      return project ? (
        <Text className={cn("text-xs", tone.text)} numberOfLines={1}>
          {project.title}
        </Text>
      ) : null;
    case "environment":
      return content.environmentLabel ? (
        <View className="min-w-0 flex-row items-center gap-1">
          {content.environmentMachine ? (
            <EnvironmentMachineSymbol
              kind={content.environmentMachine}
              size={metrics.machineIconSize}
              tintColorClassName={tone.icon}
            />
          ) : null}
          { }
          {token.form === "compact" && content.environmentMachine ? null : (
            <Text className={cn("shrink text-xs", tone.text)} numberOfLines={1}>
              {content.environmentLabel}
            </Text>
          )}
        </View>
      ) : null;
    case "branch":
      return content.branch ? (
        <View className="min-w-0 flex-row items-center gap-1">
          <SymbolView
            name="arrow.triangle.branch"
            size={metrics.machineIconSize}
            tintColorClassName={tone.icon}
          />
          {token.form === "compact" ? null : (
            <Text
              className={cn("shrink text-xs", tone.text)}
              ellipsizeMode="middle"
              numberOfLines={1}
            >
              {content.branch}
            </Text>
          )}
        </View>
      ) : null;
    case "issues":
      return content.issues?.[0] ? (
        <View className="flex-row items-center gap-1">
          <SymbolView name="git.issue" size={12} tintColorClassName={tone.icon} />
          <Text className={cn("font-mono text-xs", tone.text)}>
            {content.issues.length === 1
              ? content.issues[0].displayKey.replace(/^#/, "")
              : content.issues.length}
          </Text>
        </View>
      ) : null;
    case "pullRequest": {
      if (!pr) return null;
      const badge = <PullRequestBadge pr={pr} mutedIcon={tone.mutedIcon} />;
      return content.pullRequestAction ? (
        <Pressable
          className="-m-2.5 flex-row items-center gap-1 p-2.5"
          accessibilityRole="button"
          accessibilityLabel={content.pullRequestAction.label}
          onPress={content.pullRequestAction.onPress}
          onLongPress={() => undefined}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          {badge}
        </Pressable>
      ) : (
        <View className="flex-row items-center gap-1">{badge}</View>
      );
    }
    case "agents":
      return agents ? (
        <View className="flex-row items-center">
          <ProviderInstanceIcon
            iconUrl={agents.iconUrl}
            provider={agents.instance.driverKind}
            size={14}
            displayName={agents.instance.displayName}
            accentColor={agents.instance.accentColor}
            showBadge={agents.instance.showBadge}
            surfaceColor={tone.providerSurfaceColor}
          />
          {agents.nameLabel ? (
            <Text
              className={cn("ml-1.5 text-xs", tone.text)}
              ellipsizeMode="middle"
              numberOfLines={1}
              style={{ maxWidth: 140 }}
            >
              {agents.nameLabel}
            </Text>
          ) : null}
        </View>
      ) : null;
    case "subagents":
      return content.subagents > 0 ? (
        <View className="flex-row items-center gap-1">
          <SymbolView name="person.2" size={12} tintColorClassName={tone.icon} />
          <Text className={cn("font-mono text-xs", tone.text)}>
            {content.subagents}
          </Text>
        </View>
      ) : null;
    case "time":
      return content.timeLabel ? (
        <Text className={cn("text-xs tabular-nums", tone.time)}>{content.timeLabel}</Text>
      ) : null;
    case "spacer":
      return <View className="flex-1" />;
    case "terminals":
      return null;
  }
}

const isTextItem = (token: SidebarRowToken) =>
  token.id === "title" ||
  token.id === "projectName" ||
  ((token.id === "branch" || token.id === "environment") && token.form !== "compact");

export function ThreadRowLines(props: {
  readonly content: ThreadRowItemContent;
  readonly layout: SidebarRowLayout;
  readonly error?: { readonly text: string; readonly className: string } | null;
  readonly status?: ReactNode;
  readonly topTrailing?: ReactNode;
  readonly belowTitle?: ReactNode;
}) {
  const { content, layout } = props;
  const { metrics } = content;
  const status = props.status ?? null;
  const nodes = new Map<SidebarRowToken, ReactNode>();
  const itemNode = (token: SidebarRowToken) => {
    if (nodes.has(token)) return nodes.get(token);
    const node =
      token.id === "time" && status !== null ? status : threadRowItemNode(token, content);
    nodes.set(token, node);
    return node;
  };
  const titleLine =
    (["top", "middle", "bottom"] as const).find((line) =>
      layout[line].some((token) => token.id === "title"),
    ) ?? "top";
  const errorLine = props.error ? (titleLine === "bottom" ? "middle" : "bottom") : null;
  const resolvedLines = resolveSidebarRowLines({
    lines: layout,
    titleLine,
    keepLines: errorLine ? [...layout.keepLines, errorLine] : layout.keepLines,
    hasContent: (token) => itemNode(token) !== null,
  });
  const lines =
    errorLine && resolvedLines[errorLine] === null
      ? { ...resolvedLines, [errorLine]: [] }
      : resolvedLines;
  const slotTime = layout.top.at(-1)?.id === "time" ? layout.top.at(-1) : undefined;
  const timeShown = (["top", "middle", "bottom"] as const).some((line) =>
    layout[line].some((token) => token.id === "time"),
  );
  const trailing = slotTime ? itemNode(slotTime) : timeShown ? null : status;
  const titleTextInset = layout[titleLine]
    .slice(
      0,
      layout[titleLine].findIndex((token) => token.id === "title"),
    )
    .some((token) => token.id === "projectIcon" && content.project)
    ? metrics.projectIconSize + 8
    : 0;
  const renderItems = (tokens: ReadonlyArray<SidebarRowToken>) =>
    tokens.map((token) => {
      const node = itemNode(token);
      if (node === null) return null;
      const grows =
        token.id === "spacer" ||
        (token.id === "title" && !tokens.some((other) => other.id === "spacer"));
      return (
        <View
          key={token.key}
          className={cn("min-w-0", grows ? "flex-1" : isTextItem(token) ? "shrink" : "shrink-0")}
        >
          {node}
        </View>
      );
    });
  return (
    <>
      {(["top", "middle", "bottom"] as const).map((line) => {
        const tokens = lines[line];
        if (tokens === null) return null;
        const isTitleLine = line === titleLine;
        const shown =
          line === "top" && slotTime ? tokens.filter((token) => token !== slotTime) : tokens;
        return (
          <View key={line}>
            <View
              className={cn("flex-row gap-2", isTitleLine ? "items-start" : "mt-1 items-center")}
              style={{
                minHeight: isTitleLine ? metrics.titleLineHeight : metrics.metadataLineHeight,
                paddingLeft: isTitleLine ? 0 : titleTextInset,
              }}
            >
              {line === errorLine && props.error ? (
                <>
                  <Text className={cn("flex-1 text-xs", props.error.className)} numberOfLines={1}>
                    {props.error.text}
                  </Text>
                  {renderItems(
                    shown.filter((token) => !isTextItem(token) && token.id !== "spacer"),
                  )}
                </>
              ) : (
                renderItems(shown)
              )}
              {line === "top" ? (
                <View
                  className="ml-auto flex-row items-center gap-1.5"
                  style={{ minHeight: metrics.titleLineHeight }}
                >
                  {props.topTrailing}
                  {trailing}
                </View>
              ) : null}
            </View>
            {isTitleLine && props.belowTitle ? (
              <View className="mt-1" style={{ paddingLeft: titleTextInset }}>
                {props.belowTitle}
              </View>
            ) : null}
          </View>
        );
      })}
    </>
  );
}
