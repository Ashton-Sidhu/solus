import * as Dialog from "../../components/ui/Dialog";
import { resolveSessionProviderInstance, type ThreadRowProviderInstance } from "./thread-provider-instance";
import {
  THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME,
  THREAD_LIST_V2_ROW_DIVIDERS,
  selectedThreadRowColors,
  getThreadListV2NewBranchMenuTitle,
  getThreadListV2RowAppearance,
} from "./thread-list-v2-row-appearance";
import { RowPressable } from "../../components/ui/RowPressable";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { sessionOrder } from "./session-order";
import { canControlSessionList, listActions } from "./list-actions";
import { solus } from "../../runtime";
import { useListened } from "@solus-mobile/app/app-context";
import { useSessionRow } from "@solus-mobile/app/use-session-list";
import type {
  SessionListPendingItem,
  SessionListSessionItem,
} from "@solus-mobile/features/sessions/session-list-layout";
import {
  canSnooze,
  dotMarkOf,
  isUnread as isRowUnread,
  shownStatusOf,
  wokeAtOf,
} from "@solus-mobile/features/sessions/session-list-rules";
import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { minuteTick } from "@solus-mobile/lib/clock";
import { hostPathBaseName, isAbsoluteHostPath } from "@solus/contracts/host-path";
import { resourceAllows } from "@solus/contracts/permissions";
import type { DotMarkName } from "@solus/client-core/dot-marks";
import {
  resolveSidebarRowLines,
  type SidebarRowLayout,
  type SidebarRowToken,
} from "@solus-mobile/lib/client/threadRowLayout";
import { threadChipCopyTarget } from "@solus-mobile/lib/client/threadReference";
import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import {
  memo,
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Platform, Pressable, useWindowDimensions, View, type TextLayoutEvent } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { DotMatrix } from "../../components/ui/DotMatrix";
import { DOT_MARK_LABEL, STATE_GLYPHS, type StateGlyph } from "./state-marks";
import { StateMarkDuration } from "./StateMark";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { ProviderInstanceIcon } from "../../components/ProviderIcon";
import { minuteTickToEpochMs, useDeadlinePassed } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { copyThreadReference } from "../../lib/copyThreadReference";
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
import { useCanMoveSessionWorkspace } from "./session-workspace";
import { useOpenContinueBlock } from "./session-continuation";
import { continueBlockText } from "./continue-block-text";
import {
  threadListV2ShowMoreAccessibilityLabel,
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2SnoozePresets,
  dotMarkShowsElapsedTime,
  resolveThreadListV2SwipeActions,
  layoutThreadListV2RowMenuActions,
  threadListV2RowAccessibilityLabel,
  sessionTimeLabel,
  sessionSnoozeWakeLabel,
  canMarkSessionUnread,
  sessionIssueKeys,
  type ThreadListV2Status,
} from "./threadListV2";
import { QueuedMessageIcon } from "./queued-message-icon";
import { shouldRecedeThreadRow } from "./thread-row-emphasis";
import { ThreadSearchMatchExcerpt } from "./thread-search-match";
import { useSessionListRowScope } from "./session-list-row-scope";
import { MOVE_DOWN, MOVE_UP, useSessionMoveAvailability } from "./session-move-availability";
import {
  presentSessionPullRequests,
  sessionPullRequestAction,
  type SessionPullRequestMark,
} from "./session-pull-requests";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";

const STATUS_LABEL_BY_STATUS: Partial<Record<ThreadListV2Status, StateGlyph>> = {
  approval: STATE_GLYPHS.approval,
  input: STATE_GLYPHS.input,
  request: {
    label: msg("Request", { $context: "thread status, a guest request is waiting" }),
    icon: "person.crop.circle",
    className: "text-adaptive-fuchsia-600-300",
    iconTintClassName: "accent-adaptive-fuchsia-600-300",
  },
  failed: STATE_GLYPHS.failed,
  limited: STATE_GLYPHS.limited,
};

const SETTLE_ACTION: MenuAction = { id: "settle", title: msg("Settle", { $context: "verb, thread action" }), image: "checkmark" };

const UNSETTLE_ACTION: MenuAction = {
    id: "unsettle",
    title: msg("Un-settle", { $context: "verb, thread action" }),
    image: "arrow.uturn.backward",
  };

const WAKE_ACTION: MenuAction = { id: "unsnooze", title: msg("Wake thread"), image: "clock" };

const ARCHIVE_ACTION: MenuAction = {
    id: "archive",
    title: msg("Archive", { $context: "verb, thread action" }),
    image: "archivebox",
  };

function ThreadListV2Section(props: {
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
          <SymbolView name={PullRequestGlyph.pullRequest} size={12}
            tintColorClassName={sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"} />
          <Text className={cn("text-xs tabular-nums", sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-tertiary")}>
            {props.prCount}
          </Text>
        </View>
      ) : null}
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

function ThreadListV2ShelfHeader(
  props: ThreadListV2ShelfHeaderProps & { readonly kind: keyof typeof SHELF_COPY },
) {
  const gt = useGT();
  const m = useMessages();
  const copy = SHELF_COPY[props.kind];
  const label = m(copy.label);
  const count = m(copy.count, { count: props.count });
  return (
    <ThreadListV2Section
      prCount={props.prCount}
      label={props.expanded ? label : gt("{label} ({count})", { label, count: props.count })}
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
}

export const ThreadListV2WorkingShelfHeader = memo(function ThreadListV2WorkingShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="working" />;
});

export const ThreadListV2SnoozedShelfHeader = memo(function ThreadListV2SnoozedShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="snoozed" />;
});

export const ThreadListV2SettledShelfHeader = memo(function ThreadListV2SettledShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="settled" />;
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

const subscribeNever = () => () => {};

function useMinuteLabel(isLive: boolean, read: (nowMs: number) => string): string {
  const snapshot = () => (isLive ? read(minuteTickToEpochMs(minuteTick.getSnapshot())) : "");
  return useSyncExternalStore(isLive ? minuteTick.subscribe : subscribeNever, snapshot, snapshot);
}

function useHostRow(hostId: string) {
  return useListened(hostRows.changes, () => hostRows.row(hostId));
}

function machineOf(kind: string | undefined) {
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
  const selected = scope.selectedPendingKey === pendingTask.key;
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

export const SessionListRow = memo(function SessionListRow(props: {
  readonly item: SessionListSessionItem;
}) {
  const row = useSessionRow(solus.sessionList, props.item.key);
  return row ? <SessionListRowBody item={props.item} row={row} /> : null;
});

const SessionListRowBody = memo(function SessionListRowBody(props: {
  readonly item: SessionListSessionItem;
  readonly row: SessionRow;
}) {
  const { item, row } = props;
  const scope = useSessionListRowScope();
  const hostRow = useHostRow(row.hostId);
  const moveBits = useSessionMoveAvailability(row.key, scope.isWorkingShelfEnabled);
  const { width: windowWidth } = useWindowDimensions();
  const metrics = useThreadRowMetrics();
  const { projectIconSize } = metrics;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { variant, isPinned: pinnedRow, isSnoozed: snoozedRow } = item;
  const rowLayout = scope.rowLayout;
  const hostId = row.hostId;
  const sessionId = row.sessionId;
  const dormant = useSwipeRowDormant(item.key);
  const isConnected = hostRow?.readiness === "ready";
  const canOperateSession = isConnected;

  const providerInstance = resolveSessionProviderInstance(undefined, row.record.provider);
  const pr = useMemo(() => presentSessionPullRequests(row.pullRequests, m), [row.pullRequests, m]);
  const prBadgeLabel = pr ? sessionPullRequestAction(pr, m).accessibilityLabel : null;
  const { onOpenPullRequests } = scope;
  const handleOpenPullRequests = useCallback(() => {
    if (pr) onOpenPullRequests(row, pr);
  }, [onOpenPullRequests, pr, row]);

  const theme = useUniwindTheme();
  const sidebarPane = scope.pane === "sidebar";
  const selected = scope.selectedKey === row.key;
  const rowAppearance = getThreadListV2RowAppearance(theme, sidebarPane, selected);

  const snoozedUntil = row.placement.snoozedUntil;
  const snoozeHasPassed = useDeadlinePassed(snoozedUntil);
  const wokeAt =
    variant === "slim"
      ? null
      : wokeAtOf(row, snoozedUntil === null ? 0 : snoozeHasPassed ? snoozedUntil : snoozedUntil - 1);
  const title = row.automationName ?? row.title;
  const automationMark = row.automationName !== undefined ? (
    <SymbolView
      name="gearshape"
      size={16}
      tintColorClassName={rowAppearance.mutedIconTintClassName}
      type="monochrome"
    />
  ) : null;
  const status = shownStatusOf(row);
  const isUnread = isRowUnread(row);
  const { onSelectSession } = scope;
  const selectSession = () => {
    if (canOperateSession && (isUnread || row.isMarkedUnread || wokeAt !== null || status === "failed")) {
      void listActions.setRead(row, true);
    }
    onSelectSession(row);
  };
  const pressSession = () => solus.pressSession(row.hostId, row.sessionId);
  const showsWoke = status === "ready" && wokeAt !== null;
  const dotMark = dotMarkOf(row, status);
  const statusEntry = STATUS_LABEL_BY_STATUS[status] ?? (isUnread ? STATE_GLYPHS.done : undefined);
  const recede = shouldRecedeThreadRow({ status, selected });
  const place = { variant, isSnoozed: snoozedRow, isPinned: pinnedRow };
  const timeLabel = useMinuteLabel(true, (nowMs) => sessionTimeLabel(row, place, wokeAt !== null, nowMs, m));
  const snoozeWakeLabelText =
    useMinuteLabel(snoozedRow && snoozedUntil !== null, (nowMs) => sessionSnoozeWakeLabel(row, place, nowMs, m) ?? "") ||
    undefined;
  const slimTimeLabel = snoozedRow ? (snoozeWakeLabelText ?? timeLabel) : timeLabel;
  const rowAccessibilityLabel = threadListV2RowAccessibilityLabel(
    {
      title: automationMark ? gt("{title}, automation", { title }) : title,
      variant,
      woke: showsWoke,
      statusLabel: dotMark
        ? m(DOT_MARK_LABEL[dotMark])
        : statusEntry
          ? m(statusEntry.label)
          : undefined,
      timeLabel,
      snoozeWakeLabel: snoozedRow ? snoozeWakeLabelText : undefined,
      providerNameLabel: null,
      hasQueuedMessages: item.isQueued,
    },
    m,
  );

  const handleAcknowledgeWoke = useCallback(() => {
    if (wokeAt !== null) void listActions.setRead(row, true);
  }, [wokeAt, row]);
  const rowAccessibilityActions = useMemo(
    () => [
      ...(prBadgeLabel ? [{ name: "openPullRequests", label: prBadgeLabel }] : []),
      ...(showsWoke ? [{ name: "dismissWoke", label: gt("Dismiss Woke notification") }] : []),
    ],
    [gt, prBadgeLabel, showsWoke],
  );

  const canShareWithGuest = isConnected && resourceAllows({ role: row.record.role }, "share");
  const canMoveSession =
    useCanMoveSessionWorkspace(hostId, row.sessionId) && row.placement.archivedAt === null;
  const canContinueOnHost = isConnected && resourceAllows({ role: row.record.role }, "drive.prompt");
  const continueBlock = useOpenContinueBlock(hostId, row.sessionId);
  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);
  const [boundKey, setBoundKey] = useState(row.key);
  if (boundKey !== row.key) {
    setBoundKey(row.key);
    setCustomSnoozeOpen(false);
  }
  const handleSettle = useCallback(() => listActions.settle(row), [row]);
  const handleSnooze = useCallback(
    (until: string) => listActions.snooze(row, Date.parse(until)),
    [row],
  );
  const handleUnsnooze = useCallback(() => listActions.unsnooze(row), [row]);
  const handleUnsettle = useCallback(() => listActions.unsettle(row), [row]);
  const handleArchive = useCallback(() => listActions.archive(row), [row]);

  const canUnsettle = variant === "slim";
  const swipeActions = resolveThreadListV2SwipeActions({
    variant,
    settlementSupported: true,
    snoozeSupported: true,
    snoozable: canSnooze(row),
    snoozed: snoozedRow,
  });
  const presetNow = useMinuteLabel(swipeActions.secondary === "snooze", (nowMs) =>
    new Date(nowMs).toISOString(),
  );
  const snoozePresets = useMemo(
    () =>
      resolveThreadListV2SnoozePresets(
        { secondary: presetNow === "" ? null : "snooze", now: presetNow },
        m,
      ),
    [m, presetNow],
  );
  const snoozePresetActions = useMemo<MenuAction[]>(
    () => [
      ...snoozePresets.map((preset) => ({
        id: `snooze:${preset.id}`,
        title: preset.label,
        subtitle: preset.whenLabel,
      })),
      { id: "snooze:custom", title: gt("Custom…", { $context: "custom snooze time" }) },
    ],
    [gt, snoozePresets],
  );
  const canReorder = pinnedRow
    ? canControlSessionList(row.hostId)
    : !scope.isWorkingShelfEnabled && canControlSessionList(row.hostId);
  const canMoveUp = variant === "card" && (moveBits & MOVE_UP) !== 0;
  const canMoveDown = variant === "card" && (moveBits & MOVE_DOWN) !== 0;
  const reorderMenuItems = useMemo<MenuAction[]>(
    () =>
      canReorder
        ? [
            { id: "arrange", title: gt("Arrange threads…"), image: "line.3.horizontal" },
            {
              id: "move-up",
              title: gt("Move up"),
              image: "arrow.up",
              attributes: { disabled: !canMoveUp },
            } satisfies MenuAction,
            {
              id: "move-down",
              title: gt("Move down"),
              image: "arrow.down",
              attributes: { disabled: !canMoveDown },
            } satisfies MenuAction,
          ]
        : [],
    [gt, canMoveDown, canMoveUp, canReorder],
  );
  const isPinnedSession = row.placement.pinnedAt !== null;
  const pinMenuItems = useMemo<MenuAction[]>(
    () => [
      isPinnedSession
        ? {
            id: "unpin",
            title: gt("Unpin", { $context: "verb, thread action" }),
            image: "pin.slash",
          }
        : { id: "pin", title: gt("Pin", { $context: "verb, thread action" }), image: "pin" },
    ],
    [gt, isPinnedSession],
  );
  const canSetAutoSettle = canControlSessionList(row.hostId);
  const autoSettleDisabled = row.state?.autoSettleDisabledAt != null;
  const autoSettleMenuItems = useMemo<MenuAction[]>(
    () =>
      canSetAutoSettle
        ? [
            {
              id: "auto-settle",
              title: gt("Auto-settle behavior"),
              image: "timer",
              subactions: [
                {
                  id: "auto-settle:enabled",
                  title: gt("Follow settings"),
                  state: autoSettleDisabled ? "off" : "on",
                },
                {
                  id: "auto-settle:disabled",
                  title: gt("Never", { $context: "never auto-settle this thread" }),
                  state: autoSettleDisabled ? "on" : "off",
                },
              ],
            } satisfies MenuAction,
          ]
        : [],
    [gt, canSetAutoSettle, autoSettleDisabled],
  );
  const canMarkUnread = canMarkSessionUnread(row);
  const titleMenuItems = useMemo<MenuAction[]>(
    () => [
      {
        id: "rename",
        title: gt("Rename", { $context: "verb, thread action" }),
        image: "square.and.pencil",
      },
      ...(isConnected
        ? [{ id: "regenerate-title", title: gt("Regenerate title"), image: "arrow.clockwise" }]
        : []),
      ...(canMarkUnread
        ? [{ id: "mark-unread", title: gt("Mark unread"), image: "envelope.badge" }]
        : []),
    ],
    [canMarkUnread, gt, isConnected],
  );
  const branch = row.record.branch || null;
  const menuActions = useMemo<MenuAction[]>(() => {
    const nested = Platform.OS === "ios";
    const localized = (action: MenuAction): MenuAction => ({ ...action, title: m(action.title) });
    const direct: MenuAction[] = [
      ...(branch
        ? [
            {
              id: "new-thread-on-branch",
              title: getThreadListV2NewBranchMenuTitle(branch, m),
              image: "square.and.pencil",
            },
          ]
        : []),
      { id: "copy-thread", title: gt("Copy thread"), image: "text.bubble" },
      { id: "copy-thread-id", title: gt("Copy thread ID"), image: "doc.on.doc" },
      ...(canShareWithGuest
        ? [{ id: "share-guest", title: gt("Share with guest"), image: "person.badge.plus" }]
        : []),
      ...(canMoveSession ? [{ id: "move-session", title: gt("Move to project…"), image: "folder" }] : []),
      ...(canContinueOnHost
        ? [
            {
              id: "continue-on-host",
              title: gt("Continue on another host"),
              image: "arrow.up.right",
              ...(continueBlock !== null && {
                subtitle: continueBlockText(continueBlock, gt),
                attributes: { disabled: true },
              }),
            },
          ]
        : []),
    ];
    if (snoozedRow) {
      return layoutThreadListV2RowMenuActions(
        {
          nested,
          direct: [...direct, localized(WAKE_ACTION)],
          reorder: [],
          pin: [],
          secondary: [
            ...titleMenuItems,
            ...autoSettleMenuItems,
            localized(ARCHIVE_ACTION),
          ],
        },
        m,
      );
    }
    if (canUnsettle) {
      return layoutThreadListV2RowMenuActions(
        {
          nested,
          direct: [...direct, localized(UNSETTLE_ACTION)],
          reorder: reorderMenuItems.filter(
            (action) => action.id !== "move-up" && action.id !== "move-down",
          ),
          pin: pinMenuItems,
          secondary: [
            ...titleMenuItems,
            ...autoSettleMenuItems,
            localized(ARCHIVE_ACTION),
          ],
        },
        m,
      );
    }
    return layoutThreadListV2RowMenuActions(
      {
        nested,
        direct: [
          ...direct,
          localized(SETTLE_ACTION),
          ...(swipeActions.secondary === "snooze"
            ? [
                {
                  id: "snooze",
                  title: gt("Snooze", { $context: "verb, thread action" }),
                  image: "clock",
                  subactions: snoozePresetActions,
                },
              ]
            : []),
        ],
        reorder: reorderMenuItems,
        pin: pinMenuItems,
        secondary: [
          ...titleMenuItems,
          ...autoSettleMenuItems,
          localized(ARCHIVE_ACTION),
        ],
      },
      m,
    );
  }, [
    autoSettleMenuItems,
    branch,
    canContinueOnHost,
    canMoveSession,
    continueBlock,
    canShareWithGuest,
    canUnsettle,
    pinMenuItems,
    reorderMenuItems,
    snoozePresetActions,
    snoozedRow,
    gt,
    m,
    swipeActions.secondary,
    titleMenuItems,
  ]);
  const { onNewSessionOnBranch } = scope;
  const handleMenuAction = useCallback(
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      const event = nativeEvent.event;
      if (event === "new-thread-on-branch") onNewSessionOnBranch(row);
      if (event === "settle") void handleSettle();
      if (event === "unsettle") void handleUnsettle();
      if (event === "unsnooze") void handleUnsnooze();
      if (event === "pin") void listActions.pin(row);
      if (event === "unpin") void listActions.unpin(row);
      if (event === "auto-settle:enabled") void listActions.setAutoSettle(row, true);
      if (event === "auto-settle:disabled") void listActions.setAutoSettle(row, false);
      if (event === "arrange") sessionOrder.setArrangementOpen(true);
      if (event === "move-up") void listActions.move(row, "up");
      if (event === "move-down") void listActions.move(row, "down");
      if (event === "archive") void handleArchive();
      if (event === "rename") listActions.rename(row);
      if (event === "regenerate-title") void listActions.regenerateTitle(row);
      if (event === "mark-unread") void listActions.setRead(row, false);
      if (event === "copy-thread") {
        const target = threadChipCopyTarget(
          { hostId: row.hostId, sessionId: row.sessionId },
          row.title,
          m,
        );
        void copyThreadReference(target).then((didCopy) => {
          if (!didCopy) Dialog.alert(target.failureTitle, gt("Try copying this thread again."));
        });
      }
      if (event === "copy-thread-id") {
        copyTextWithHaptic(row.sessionId, { target: "thread-id" });
      }
      if (event === "share-guest") {
        navigation.navigate("ThreadGuestShare", { environmentId: hostId, threadId: sessionId });
      }
      if (event === "move-session" && canMoveSession) {
        navigation.navigate("ThreadWorkspace", { environmentId: hostId, threadId: sessionId });
      }
      if (event === "continue-on-host" && continueBlock === null) {
        navigation.navigate("NewTaskEnvironment", {
          continueOn: { environmentId: hostId, threadId: sessionId },
        });
      }
      if (event === "snooze:custom") {
        setCustomSnoozeOpen(true);
        return;
      }
      const snoozeSelection = resolveThreadListV2SnoozeMenuSelection({
        event,
        displayedPresets: snoozePresets,
        now: new Date(),
      });
      if (snoozeSelection._tag === "selected") {
        void handleSnooze(snoozeSelection.preset.snoozedUntil);
      } else if (snoozeSelection._tag === "expired") {
        Dialog.alert(
          gt("Could not snooze thread"),
          gt("That snooze time has passed. Choose another time."),
        );
      }
    },
    [
      canMoveSession,
      continueBlock,
      gt,
      handleArchive,
      handleSettle,
      handleSnooze,
      handleUnsettle,
      handleUnsnooze,
      hostId,
      m,
      navigation,
      onNewSessionOnBranch,
      row,
      sessionId,
      snoozePresets,
    ],
  );
  const primaryAction = useMemo(() => {
    if (swipeActions.primary === "archive") {
      return {
        accessibilityLabel: gt("Archive {title}", { title: row.title }),
        icon: "archivebox" as const,
        label: gt("Archive", { $context: "verb, thread action" }),
        swipeHint: gt("Opens the thread. Swipe left to archive."),
        swipeSnoozeHint: gt("Opens the thread. Swipe left for archive and snooze actions."),
        onPress: handleArchive,
      };
    }
    if (swipeActions.primary === "unsnooze") {
      return {
        accessibilityLabel: gt("Wake {title} now", { title: row.title }),
        icon: "clock" as const,
        label: gt("Wake", { $context: "verb, thread action" }),
        swipeHint: gt("Opens the thread. Swipe left to wake."),
        swipeSnoozeHint: gt("Opens the thread. Swipe left for wake and snooze actions."),
        onPress: handleUnsnooze,
      };
    }
    return swipeActions.primary === "unsettle"
      ? {
          accessibilityLabel: gt("Un-settle {title}", { title: row.title }),
          icon: "arrow.uturn.backward" as const,
          label: gt("Un-settle", { $context: "verb, thread action" }),
          swipeHint: gt("Opens the thread. Swipe left to un-settle."),
          swipeSnoozeHint: gt("Opens the thread. Swipe left for un-settle and snooze actions."),
          onPress: handleUnsettle,
        }
      : {
          accessibilityLabel: gt("Settle {title}", { title: row.title }),
          icon: "checkmark" as const,
          label: gt("Settle", { $context: "verb, thread action" }),
          swipeHint: gt("Opens the thread. Swipe left to settle."),
          swipeSnoozeHint: gt("Opens the thread. Swipe left for settle and snooze actions."),
          onPress: handleSettle,
        };
  }, [
    gt,
    handleArchive,
    handleSettle,
    handleUnsettle,
    handleUnsnooze,
    swipeActions.primary,
    row.title,
  ]);
  const secondaryAction = useMemo(
    () =>
      swipeActions.secondary === "snooze"
        ? {
            accessibilityLabel: gt("Choose when to snooze {title}", { title: row.title }),
            icon: "clock" as const,
            label: gt("Snooze", { $context: "verb, thread action" }),
            menu: {
              actions: snoozePresetActions,
              onPressAction: handleMenuAction,
              title: gt("Snooze until"),
            },
            onPress: () => undefined,
          }
        : null,
    [gt, handleMenuAction, snoozePresetActions, swipeActions.secondary, row.title],
  );
  const swipeAccessibilityHint = !canOperateSession
    ? gt("Opens the thread")
    : secondaryAction === null
      ? primaryAction.swipeHint
      : primaryAction.swipeSnoozeHint;

  const rowProject = row.folderFallback
    ? { title: row.folderFallback.title, workspaceRoot: row.folderFallback.path }
    : row.project
      ? { title: row.project.name, workspaceRoot: null }
      : null;
  const issues = useMemo(() => sessionIssueKeys(row), [row]);
  const pinMark = pinnedRow ? (
    <SymbolView
      name="pin"
      size={11}
      tintColorClassName={rowAppearance.mutedIconTintClassName}
      type="monochrome"
    />
  ) : null;
  const statusValue: ThreadRowStatusValue | null = showsWoke
    ? { kind: "woke", onDismiss: handleAcknowledgeWoke }
    : dotMark
      ? {
          kind: "dot",
          mark: dotMark,
          goalLabel: null,
          startedAt:
            row.turn === "active" && row.statusSince !== null
              ? new Date(row.statusSince).toISOString()
              : null,
        }
      : statusEntry
        ? { kind: "glyph", glyph: statusEntry }
        : null;
  const rowStatus = statusValue ? (
    <ThreadRowStatus environmentId={hostId} selected={selected} value={statusValue} />
  ) : null;
  const rowActivity = rowStatus ?? (
    <Text
      className={cn(
        "text-xs tabular-nums",
        selected
          ? selectedThreadRowColors.foregroundClassName
          : rowAppearance.tertiaryForegroundClassName,
      )}
    >
      {timeLabel}
    </Text>
  );
  const prBadge = pr ? (
    <Pressable
      className="-m-2.5 flex-row items-center gap-1 p-2.5"
      accessibilityRole="button"
      accessibilityLabel={prBadgeLabel ?? undefined}
      onPress={handleOpenPullRequests}
      onLongPress={() => undefined}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <SymbolView
        name={
          pr.state === null
            ? PullRequestGlyph.pullRequest
            : pullRequestStatus({ state: pr.state, isDraft: pr.isDraft }).icon
        }
        size={12}
        tintColorClassName={
          pr.state === null || pr.isDraft
            ? rowAppearance.mutedIconTintClassName
            : pr.state === "open"
              ? "accent-adaptive-emerald-600-400"
              : pr.state === "closed"
                ? "accent-adaptive-rose-600-400"
                : "accent-adaptive-violet-600-400"
        }
      />
      <Text
        accessibilityLabel={pr.accessibilityLabel}
        className={cn("font-mono text-xs", pr.textClassName)}
      >
        {pr.label}
      </Text>
    </Pressable>
  ) : null;
  const rowItemContent: ThreadRowItemContent = {
    environmentId: hostId,
    title,
    titleClassName: cn(
      "text-base",
      !recede && "font-t3-medium",
      selected ? selectedThreadRowColors.foregroundClassName : rowAppearance.foregroundClassName,
    ),
    project: rowProject
      ? {
          title: rowProject.title,
          workspaceRoot: rowProject.workspaceRoot,
          project: row.project ?? undefined,
        }
      : null,
    branch,
    issues,
    pr,
    pullRequestAction: prBadgeLabel ? { label: prBadgeLabel, onPress: handleOpenPullRequests } : null,
    environmentLabel: hostRow?.label ?? row.hostLabel,
    environmentMachine: machineOf(hostRow?.kind),
    agents: providerInstance
      ? { instance: providerInstance, iconUrl: undefined, nameLabel: null }
      : null,
    subagents: 0,
    timeLabel,
    metrics,
    tone: {
      text: selected
        ? selectedThreadRowColors.mutedForegroundClassName
        : rowAppearance.tertiaryForegroundClassName,
      icon: selected
        ? selectedThreadRowColors.mutedIconTintClassName
        : rowAppearance.tertiaryIconTintClassName,
      mutedIcon: rowAppearance.mutedIconTintClassName,
      time: selected
        ? selectedThreadRowColors.foregroundClassName
        : rowAppearance.tertiaryForegroundClassName,
      providerSurfaceColor: rowAppearance.providerIconSurfaceColor,
    },
  };
  const searchMatch = scope.contentOnlyKeys.has(row.key)
    ? scope.searchMatches.get(row.key)
    : undefined;
  const cardContent = (
    <ThreadRowLines
      content={rowItemContent}
      layout={rowLayout}
      topTrailing={
        <>
          {automationMark}
          {item.isQueued ? <QueuedMessageIcon selected={selected} /> : null}
        </>
      }
      status={rowStatus ?? undefined}
      belowTitle={
        searchMatch ? (
          <ThreadSearchMatchExcerpt
            sidebar={sidebarPane}
            match={searchMatch}
            query={scope.searchQuery}
            selected={selected}
          />
        ) : null
      }
    />
  );

  const fadedCardContent = recede ? (
    <View style={{ opacity: 0.55 }}>{cardContent}</View>
  ) : (
    cardContent
  );

  const rowContent = (close: () => void) =>
    variant === "card" && !pinnedRow ? (
      <RowPressable
        key={row.key}
        interactionClassName={rowAppearance.interactionClassName}
        interactionOpacity={rowAppearance.interactionOpacity}
        className={rowAppearance.className}
        accessibilityHint={swipeAccessibilityHint}
        accessibilityLabel={rowAccessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityActions={rowAccessibilityActions}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "openPullRequests") handleOpenPullRequests();
          if (event.nativeEvent.actionName === "dismissWoke") handleAcknowledgeWoke();
        }}
        onPressIn={pressSession}
        onPress={() => {
          close();
          selectSession();
        }}
        style={rowAppearance.cardStyle}
      >
        {sidebarPane ? (
          fadedCardContent
        ) : (
          <View>
            <View className={THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME}>{fadedCardContent}</View>
            {THREAD_LIST_V2_ROW_DIVIDERS && item.hasTrailingDivider ? (
              <View className="ml-5 h-px bg-border-subtle" />
            ) : null}
          </View>
        )}
      </RowPressable>
    ) : (
      <RowPressable
        key={row.key}
        interactionClassName={rowAppearance.interactionClassName}
        interactionOpacity={rowAppearance.interactionOpacity}
        accessibilityHint={swipeAccessibilityHint}
        accessibilityLabel={rowAccessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        className={rowAppearance.className}
        accessibilityActions={pinnedRow && variant === "card" ? rowAccessibilityActions : undefined}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "openPullRequests") handleOpenPullRequests();
          if (event.nativeEvent.actionName === "dismissWoke") handleAcknowledgeWoke();
        }}
        onPressIn={pressSession}
        onPress={() => {
          close();
          selectSession();
        }}
        style={rowAppearance.style}
      >
        <View
          className={cn(
            THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME,
            "min-h-[44px] flex-row items-center gap-2 py-2",
            sidebarPane && "px-3",
          )}
        >
          {rowProject ? (
            <View className="opacity-40">
              <ProjectFavicon
                environmentId={hostId}
                project={row.project ?? undefined}
                size={projectIconSize}
                projectTitle={rowProject.title}
                workspaceRoot={rowProject.workspaceRoot}
              />
            </View>
          ) : null}
          <View className="min-w-0 flex-1">
            <Text
              className={cn(
                "text-base",
                selected
                  ? selectedThreadRowColors.foregroundClassName
                  : rowAppearance.mutedForegroundClassName,
              )}
              numberOfLines={1}
            >
              {title}
            </Text>
            {!pinnedRow && searchMatch ? (
              <ThreadSearchMatchExcerpt
                sidebar={sidebarPane}
                match={searchMatch}
                query={scope.searchQuery}
                selected={selected}
              />
            ) : null}
          </View>
          {automationMark}
          {pinMark}
          {item.isQueued ? <QueuedMessageIcon selected={selected} /> : null}
          {pinnedRow && variant === "card" ? prBadge : null}
          {pinnedRow && variant === "card" ? rowActivity : slimTimeLabel ? (
            <Text
              className={cn(
                "font-mono text-sm tabular-nums",
                selected
                  ? selectedThreadRowColors.mutedForegroundClassName
                  : snoozedRow
                    ? rowAppearance.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
              )}
            >
              {slimTimeLabel}
            </Text>
          ) : null}
        </View>
      </RowPressable>
    );

  return (
    <View collapsable={false}>
      {canOperateSession && customSnoozeOpen && (
        <CustomSnoozeSheet onClose={() => setCustomSnoozeOpen(false)} onSnooze={handleSnooze} />
      )}
      <ThreadSwipeable
        dormant={dormant || !canOperateSession}
        threadKey={row.key}
        backgroundColor={rowAppearance.swipeBackgroundColor}
        compactActions={variant === "slim"}
        containerStyle={rowAppearance.swipeContainerStyle}
        enableTrackpadSwipe
        fullSwipeAction="primary"
        fullSwipeWidth={scope.fullSwipeWidth ?? windowWidth - 32}
        listAnimatesLayout
        onSwipeableClose={scope.onSwipeableClose}
        onSwipeableWillOpen={scope.onSwipeableWillOpen}
        primaryAction={primaryAction}
        secondaryAction={secondaryAction}
        resetKey={`${row.key}:${variant}:${snoozedRow}:${row.placement.settledAt}:${snoozedUntil}:${row.placement.pinnedAt}`}
        simultaneousWith={scope.simultaneousSwipeGesture}
        threadTitle={row.title}
      >
        {(close) => (
          <Menu
            accessibilityLabel={rowAccessibilityLabel}
            actions={menuActions}
            onPressAction={handleMenuAction}
            shouldOpenOnLongPress
          >
            {rowContent(close)}
          </Menu>
        )}
      </ThreadSwipeable>
    </View>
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
        accessibilityLabel={gt("Dismiss Woke notification")}
        onPress={value.onDismiss}
        onLongPress={() => undefined}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <SymbolView
          name="bell.badge"
          size={13}
          tintColorClassName={
            selected ? selectedThreadRowColors.iconTintClassName : "accent-warning-foreground"
          }
          type="monochrome"
          weight="semibold"
        />
        <Text
          className={cn(
            "text-xs font-t3-bold",
            selected ? selectedThreadRowColors.foregroundClassName : "text-warning-foreground",
          )}
        >
          {gt("Woke", { $context: "thread came back from snooze" })}
        </Text>
      </Pressable>
    );
  }
  if (value.kind === "dot") {
    const showsTime = dotMarkShowsElapsedTime(value.mark);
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
        { }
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
      </View>
    );
  }
  const { glyph } = value;
  return (
    <View className="flex-row items-center gap-1">
      <SymbolView
        name={glyph.icon}
        size={13}
        tintColorClassName={selected ? selectedThreadRowColors.iconTintClassName : glyph.iconTintClassName}
        type="monochrome"
        weight="bold"
      />
      {glyph.glyphOnly ? null : (
        <Text
          className={cn(
            "text-xs font-t3-bold",
            selected ? selectedThreadRowColors.foregroundClassName : glyph.className,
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
      const badge = (
        <>
          <SymbolView
            name={
              pr.kind === "stack"
                ? PullRequestGlyph.stack
                : pr.state === null
                  ? PullRequestGlyph.pullRequest
                  : pullRequestStatus({ state: pr.state, isDraft: pr.isDraft }).icon
            }
            size={12}
            tintColorClassName={
              pr.state === null || pr.isDraft
                ? tone.mutedIcon
                : pr.state === "open"
                  ? "accent-adaptive-emerald-600-400"
                  : pr.state === "closed"
                    ? "accent-adaptive-rose-600-400"
                    : "accent-adaptive-violet-600-400"
            }
          />
          <Text
            accessibilityLabel={pr.accessibilityLabel}
            className={cn("font-mono text-xs", pr.textClassName)}
          >
            {pr.label}
          </Text>
        </>
      );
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
