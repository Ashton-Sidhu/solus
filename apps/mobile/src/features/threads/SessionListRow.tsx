import * as Dialog from "../../components/ui/Dialog";
import { resolveSessionProviderInstance } from "./thread-provider-instance";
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
import { SessionGroup } from "./SessionGroup";
import { useSessionRow } from "@solus-mobile/app/use-session-list";
import type { SessionListSessionItem } from "@solus-mobile/features/sessions/session-list-layout";
import {
  canSnooze,
  dotMarkOf,
  isUnread as isRowUnread,
  shownStatusOf,
  wokeAtOf,
} from "@solus-mobile/features/sessions/session-list-rules";
import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import { minuteTick } from "@solus-mobile/lib/clock";
import { resourceAllows } from "@solus/contracts/permissions";
import { threadChipCopyTarget } from "@solus-mobile/lib/client/threadReference";
import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import { msg, useGT, useMessages } from "gt-react-native";
import { memo, useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, useWindowDimensions, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { DOT_MARK_LABEL, STATE_GLYPHS, STATUS_LABEL_BY_STATUS } from "./state-marks";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { minuteTickToEpochMs, useDeadlinePassed } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { copyThreadReference } from "../../lib/copyThreadReference";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useSwipeRowDormant } from "../home/swipe-row-activation";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { useCanMoveSessionWorkspace } from "./session-workspace";
import { useOpenContinueBlock } from "./session-continuation";
import { continueBlockText } from "./continue-block-text";
import {
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2SwipeActions,
  layoutThreadListV2RowMenuActions,
  threadListV2RowAccessibilityLabel,
  sessionTimeLabel,
  sessionSnoozeWakeLabel,
  sessionReadAction,
  sessionIssueKeys,
} from "./threadListV2";
import { QueuedMessageIcon } from "./queued-message-icon";
import { shouldRecedeThreadRow } from "./thread-row-emphasis";
import { ThreadSearchMatchExcerpt } from "./thread-search-match";
import { useSessionListRowScope, type SessionListRowScope } from "./session-list-row-scope";
import { MOVE_DOWN, MOVE_UP, useSessionMoveAvailability } from "./session-move-availability";
import { presentSessionPullRequests, sessionPullRequestAction } from "./session-pull-requests";
import {
  machineOf,
  PullRequestBadge,
  ThreadRowLines,
  ThreadRowStatus,
  useHostRow,
  useThreadRowMetrics,
  type ThreadRowItemContent,
  type ThreadRowStatusValue,
} from "./thread-list-v2-items";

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

const noSnoozeMenu = { minute: "", presets: [], actions: [] };
const emptySnoozeMenu = () => noSnoozeMenu;
const subscribeNever = () => () => {};

function useSnoozeMenu(enabled: boolean, read: SessionListRowScope["readSnoozeMenu"]) {
  const snapshot = enabled ? read : emptySnoozeMenu;
  return useSyncExternalStore(enabled ? minuteTick.subscribe : subscribeNever, snapshot, snapshot);
}

function useMinuteLabel(isLive: boolean, read: (nowMs: number) => string): string {
  const snapshot = () => (isLive ? read(minuteTickToEpochMs(minuteTick.getSnapshot())) : "");
  return useSyncExternalStore(isLive ? minuteTick.subscribe : subscribeNever, snapshot, snapshot);
}

export const SessionListRow = memo(function SessionListRow(props: {
  readonly item: SessionListSessionItem;
}) {
  const row = useSessionRow(solus.sessionList, props.item.key);
  if (!row) return null;
  return (
    <>
      <SessionListRowBody item={props.item} row={row} />
      {props.item.childQuery !== undefined && (
        <SessionGroup key={row.key} row={row} selectedKey={props.item.selectedChildKey ?? null} query={props.item.childQuery} />
      )}
    </>
  );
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
  const selected = item.isSelected && !item.selectedChildKey;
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
    const current = solus.sessionList.row(row.key);
    if (
      current &&
      wokeAt !== null &&
      current.placement.snoozedUntil === snoozedUntil &&
      shownStatusOf(current) === "ready" &&
      wokeAtOf(current, Date.now()) === wokeAt
    ) {
      void listActions.unsnooze(current);
    }
  }, [wokeAt, snoozedUntil, row.key]);
  const rowAccessibilityActions = useMemo(
    () => [
      ...(prBadgeLabel ? [{ name: "openPullRequests", label: prBadgeLabel }] : []),
      ...(showsWoke ? [{ name: "dismissWoke", label: gt("Dismiss reminder") }] : []),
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
  const { onSettleSession } = scope;
  const handleSettle = useCallback(() => onSettleSession(row), [onSettleSession, row]);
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
  const { presets: snoozePresets, actions: snoozePresetActions } = useSnoozeMenu(
    swipeActions.secondary === "snooze",
    scope.readSnoozeMenu,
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
  const readAction = sessionReadAction(row, isConnected);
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
      ...(readAction
        ? [{
            id: "toggle-read",
            title: readAction === "read" ? gt("Mark read") : gt("Mark unread"),
            image: readAction === "read" ? "envelope.open" : "envelope.badge",
          }]
        : []),
    ],
    [readAction, gt, isConnected],
  );
  const branch = row.record.branch || null;
  const menuActions = useMemo<MenuAction[]>(() => {
    const nested = Platform.OS === "ios";
    const localized = (action: MenuAction): MenuAction => ({ ...action, title: m(action.title) });
    const direct: MenuAction[] = [
      ...(showsWoke ? [{ id: "dismiss-reminder", title: gt("Dismiss reminder"), image: "alarm" }] : []),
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
    showsWoke,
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
      if (event === "dismiss-reminder") handleAcknowledgeWoke();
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
      if (event === "toggle-read") void listActions.toggleRead(row);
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
      handleAcknowledgeWoke,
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
    <ThreadRowStatus inSessionGroup={item.childQuery !== undefined} environmentId={hostId} selected={selected} value={statusValue} />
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
      <PullRequestBadge pr={pr} mutedIcon={rowAppearance.mutedIconTintClassName} />
    </Pressable>
  ) : null;
  const starter = row.record.startedBy;
  const shownHostLabel = hostRow?.label ?? row.hostLabel;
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
    environmentLabel: starter?.kind === "service" ? `${starter.serviceName} · ${shownHostLabel}` : shownHostLabel,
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
  const hit = scope.searchMatches.get(row.key);
  const searchMatch = hit?.messageId === null || scope.contentOnlyKeys.has(row.key) ? hit : undefined;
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
          onSelectSession(row);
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
          onSelectSession(row);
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
