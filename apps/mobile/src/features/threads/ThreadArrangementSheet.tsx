import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useListened } from "@solus-mobile/app/app-context";
import { useSessionRow } from "@solus-mobile/app/use-session-list";
import {
  orderedSessionSection,
  type SessionListLayoutDeps,
  type SessionPendingOrder,
} from "@solus-mobile/features/sessions/session-list-layout";
import { isSnoozedAt } from "@solus-mobile/features/sessions/session-list-rules";
import type { SessionPlacement } from "@solus-mobile/features/sessions/session-row";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { memo, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Modal, Pressable, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Reanimated, { ReduceMotion, useAnimatedStyle, withTiming } from "react-native-reanimated";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { SheetHeader } from "../../components/ui/SheetHeader";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useDeadlinePassed } from "../../lib/clock";
import { deriveThreadArrangementSizing } from "../../lib/layout";
import { listActions } from "./list-actions";
import { solus } from "../../runtime";
import {
  sessionOrder,
  usePendingSessionOrder,
  useSessionArrangementOpen,
  useSessionDropBusy,
} from "./session-order";
import { hostRows } from "../layout/workspace/host-stores";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { queuedRowKeys, sessionListDeps } from "./session-list-deps";
import { threadDragGapOffset } from "./threadDragGap";
import {
  THREAD_LIST_V2_SETTLED_INITIAL_COUNT,
  THREAD_LIST_V2_SETTLED_PAGE_COUNT,
} from "./threadListV2";
import {
  createSessionMovePlanner,
  sessionDragAction,
  type SessionMoveDestination,
} from "./threadOrder";
import { useThreadListV2ShelfPreferences } from "./use-thread-list-v2-shelf-preferences";

type Section = "pinned" | "active" | "snoozed" | "settled";
type MoveSection = "pinned" | "active" | "settled";
type Destination = Exclude<SessionMoveDestination, string> & { readonly section: MoveSection };

export interface ArrangementSections {
  readonly pinned: readonly SessionPlacement[];
  readonly active: readonly SessionPlacement[];
  readonly snoozed: readonly SessionPlacement[];
  readonly settled: readonly SessionPlacement[];
  readonly nextWakeAt: number | null;
}

export interface ArrangementRowItem {
  readonly key: string;
  readonly section: Section;
  readonly kind: "header" | "session" | "more";
  readonly offset: number;
  readonly height: number;
}

type Planner = ReturnType<typeof createSessionMovePlanner>;
type Planners = { readonly pinned: Planner; readonly active: Planner };

type Drag = {
  rows: readonly ArrangementRowItem[];
  sourceSection: Section;
  key: string;
  hostId: string;
  title: string;
  startY: number;
  translation: number;
  destination: Destination | null;
};

type DragControls = {
  readonly start: (row: ArrangementRowItem) => void;
  readonly move: (translation: number) => void;
  readonly end: (cancelled: boolean) => void;
};

const SECTION_LABELS = {
  pinned: msg("Pinned", { $context: "thread list section" }),
  active: msg("Active", { $context: "thread list section" }),
  snoozed: msg("Snoozed", { $context: "thread list section" }),
  settled: msg("Settled", { $context: "thread list section" }),
} as const;

const SECTIONS = ["pinned", "active", "snoozed", "settled"] as const;

function sortNewest(
  placements: readonly SessionPlacement[],
  timeOf: (placement: SessionPlacement) => number,
): SessionPlacement[] {
  const times = new Map(placements.map((placement) => [placement, timeOf(placement)]));
  return [...placements].sort(
    (left, right) =>
      times.get(right)! - times.get(left)! ||
      left.sessionId.localeCompare(right.sessionId) ||
      left.hostId.localeCompare(right.hostId),
  );
}

export function buildArrangementSections(
  placements: readonly SessionPlacement[],
  options: {
    readonly pendingOrder: SessionPendingOrder | null;
    readonly queuedKeys: ReadonlySet<string>;
    readonly returnedAt: ((key: string) => number | undefined) | null;
  },
  deps: SessionListLayoutDeps,
  now: number,
): ArrangementSections {
  const pinned = orderedSessionSection(placements, "pinned", options, deps, now);
  const ordered = orderedSessionSection(placements, "active", options, deps, now);
  const { returnedAt } = options;
  const active =
    returnedAt === null
      ? ordered
      : sortNewest(ordered, (placement) =>
          Math.max(placement.createdAt, placement.completedAt ?? 0, returnedAt(placement.key) ?? 0),
        );
  const shown = new Set([...pinned, ...active].map((placement) => placement.key));
  const snoozed: SessionPlacement[] = [];
  const settled: SessionPlacement[] = [];
  let nextWakeAt: number | null = null;
  for (const placement of placements) {
    if (placement.archivedAt !== null || !placement.isListed || shown.has(placement.key)) continue;
    if (isSnoozedAt(placement, now)) {
      snoozed.push(placement);
      nextWakeAt = Math.min(nextWakeAt ?? Infinity, placement.snoozedUntil!);
    } else settled.push(placement);
  }
  snoozed.sort((left, right) => left.snoozedUntil! - right.snoozedUntil!);
  settled.sort(
    (left, right) =>
      (right.settledAt ?? 0) - (left.settledAt ?? 0) ||
      (left.sessionId < right.sessionId ? -1 : left.sessionId > right.sessionId ? 1 : 0),
  );
  return { pinned, active, snoozed, settled, nextWakeAt };
}

function sameOrder(left: readonly SessionPlacement[], right: readonly SessionPlacement[]) {
  return (
    left.length === right.length &&
    left.every((placement, index) => {
      const other = right[index]!;
      return (
        placement === other ||
        (placement.key === other.key &&
          placement.hostId === other.hostId &&
          placement.pinnedAt === other.pinnedAt &&
          placement.pinOrderKey === other.pinOrderKey &&
          placement.activeOrderKey === other.activeOrderKey &&
          placement.createdAt === other.createdAt)
      );
    })
  );
}

export function keepArrangementSections(
  previous: ArrangementSections | null,
  next: ArrangementSections,
): ArrangementSections {
  if (previous === null) return next;
  const kept = {
    pinned: sameOrder(previous.pinned, next.pinned) ? previous.pinned : next.pinned,
    active: sameOrder(previous.active, next.active) ? previous.active : next.active,
    snoozed: sameOrder(previous.snoozed, next.snoozed) ? previous.snoozed : next.snoozed,
    settled: sameOrder(previous.settled, next.settled) ? previous.settled : next.settled,
    nextWakeAt: next.nextWakeAt,
  };
  return SECTIONS.every((section) => kept[section] === previous[section]) &&
    kept.nextWakeAt === previous.nextWakeAt
    ? previous
    : kept;
}

export function buildArrangementRows(
  sections: ArrangementSections,
  view: {
    readonly expanded: { readonly snoozed: boolean; readonly settled: boolean };
    readonly settledVisibleCount: number;
    readonly rowHeight: number;
    readonly headerHeight: number;
  },
): ArrangementRowItem[] {
  const result: ArrangementRowItem[] = [];
  let offset = 0;
  const push = (key: string, section: Section, kind: ArrangementRowItem["kind"], height: number) => {
    result.push({ key, section, kind, offset, height });
    offset += height;
  };
  for (const section of SECTIONS) {
    if (section === "snoozed" && sections.snoozed.length === 0) continue;
    push(section, section, "header", view.headerHeight);
    if ((section === "snoozed" || section === "settled") && !view.expanded[section]) continue;
    const members =
      section === "settled"
        ? sections.settled.slice(0, view.settledVisibleCount)
        : sections[section];
    for (const placement of members) push(placement.key, section, "session", view.rowHeight);
    if (section === "settled" && sections.settled.length > members.length)
      push("settled-more", section, "more", view.rowHeight);
  }
  return result;
}

function keepArrangementRows(
  previous: readonly ArrangementRowItem[],
  next: readonly ArrangementRowItem[],
): readonly ArrangementRowItem[] {
  const byKey = new Map(previous.map((row) => [row.key, row]));
  const kept = next.map((row) => {
    const prior = byKey.get(row.key);
    return prior &&
      prior.section === row.section &&
      prior.kind === row.kind &&
      prior.offset === row.offset &&
      prior.height === row.height
      ? prior
      : row;
  });
  return kept.length === previous.length && kept.every((row, index) => row === previous[index])
    ? previous
    : kept;
}

function createSectionsReader() {
  let inputs: readonly unknown[] = [];
  let held: ArrangementSections | null = null;
  return (
    pendingOrder: SessionPendingOrder | null,
    queuedKeys: ReadonlySet<string>,
    isWorkingShelfEnabled: boolean,
    wakeAt: number | null,
    hasWoken: boolean,
  ): ArrangementSections => {
    const placements = solus.sessionList.placements();
    const next = [placements, pendingOrder, queuedKeys, isWorkingShelfEnabled, wakeAt, hasWoken];
    if (held !== null && next.every((value, index) => value === inputs[index])) return held;
    inputs = next;
    const now = Date.now();
    const returnedAt = isWorkingShelfEnabled
      ? solus.sessionList.workingReturns.observe(placements, now).returnedAt
      : null;
    held = keepArrangementSections(
      held,
      buildArrangementSections(
        placements,
        { pendingOrder, queuedKeys, returnedAt },
        sessionListDeps,
        now,
      ),
    );
    return held;
  };
}

function ArrangementRow(props: {
  height: number;
  offset: number;
  lifted: boolean;
  dragging: boolean;
  children: ReactNode;
}) {
  const { dragging, offset, lifted } = props;
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: dragging
          ? withTiming(offset, { duration: 160, reduceMotion: ReduceMotion.System })
          : offset,
      },
    ],
    opacity: lifted ? 0 : 1,
  }));
  return (
    <Reanimated.View
      style={[{ height: props.height }, style]}
      className="flex-row items-center border-b border-border-subtle px-5"
    >
      {props.children}
    </Reanimated.View>
  );
}

function DragHandle(props: {
  title: string;
  disabled: boolean;
  onStart: () => void;
  onMove: (translation: number) => void;
  onEnd: (cancelled: boolean) => void;
  onStep: (direction: "up" | "down") => void;
  sectionActions: readonly { name: MoveSection; label: string }[];
  onSectionMove: (section: MoveSection) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
}) {
  const gt = useGT();
  const latest = useRef(props);
  /* oxlint-disable react/refs -- The pan gesture captures its callbacks once per `disabled` change; they read the latest handlers when native gesture events fire. */
  latest.current = props;
  const gesture = useMemo(
    () =>
      // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
      Gesture.Pan()
        .enabled(!props.disabled)
        .minDistance(0)
        .shouldCancelWhenOutside(false)
        .runOnJS(true)
        .onStart(() => latest.current.onStart())
        .onUpdate((event) => latest.current.onMove(event.translationY))
        .onEnd((event) => latest.current.onMove(event.translationY))
        .onFinalize((_, success) => latest.current.onEnd(!success)),
    [props.disabled, latest],
  );
  /* oxlint-enable react/refs */
  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={gt("Reorder {title}", { title: props.title })}
        accessibilityHint={gt(
          "Move up and Move down reorder within this section. Other actions move between sections.",
        )}
        accessibilityState={{ disabled: props.disabled }}
        accessibilityActions={[
          ...props.sectionActions,
          ...(props.canMoveUp ? [{ name: "decrement", label: gt("Move up") }] : []),
          ...(props.canMoveDown ? [{ name: "increment", label: gt("Move down") }] : []),
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (props.disabled) return;
          const sectionAction = props.sectionActions.find(
            (action) => action.name === nativeEvent.actionName,
          );
          if (sectionAction) props.onSectionMove(sectionAction.name);
          if (nativeEvent.actionName === "decrement" && props.canMoveUp) props.onStep("up");
          if (nativeEvent.actionName === "increment" && props.canMoveDown) props.onStep("down");
        }}
        style={{
          width: 48,
          height: 48,
          alignItems: "center",
          justifyContent: "center",
          opacity: props.disabled ? 0.3 : 1,
        }}
      >
        <SymbolView
          name="line.3.horizontal"
          size={22}
          tintColorClassName="accent-foreground-muted"
        />
      </View>
    </GestureDetector>
  );
}

function moveSession(key: string, destination: SessionMoveDestination): Promise<boolean> {
  const row = solus.sessionList.row(key);
  return row ? listActions.move(row, destination) : Promise.resolve(false);
}

const ArrangementSessionRow = memo(function ArrangementSessionRow(props: {
  row: ArrangementRowItem;
  offset: number;
  isLifted: boolean;
  isDragging: boolean;
  isLocked: boolean;
  planners: Planners;
  controlHosts: ReadonlySet<string>;
  controls: DragControls;
}) {
  const m = useMessages();
  const { row, planners, controlHosts } = props;
  const session = useSessionRow(solus.sessionList, row.key);
  const hostId = session?.hostId;
  const pinnedAt = session?.placement.pinnedAt ?? null;
  const canControl = hostId !== undefined && controlHosts.has(hostId);
  const planner = row.section === "pinned" || row.section === "active" ? planners[row.section] : null;
  const sectionActions = useMemo(
    () =>
      (["pinned", "active", "settled"] as const).flatMap<{ name: MoveSection; label: string }>(
        (section) => {
          if (section === row.section) return [];
          const label = sessionDragAction(row.section, section, m);
          if (!label) return [];
          if (section === "settled") return canControl ? [{ name: section, label }] : [];
          if (
            ((section === "pinned" || pinnedAt !== null) && !canControl) ||
            (section === "active" &&
              (row.section === "settled" || row.section === "snoozed") &&
              !canControl)
          )
            return [];
          return planners[section](row.key, { section, targetKey: null, placement: "before" })
            ? [{ name: section, label }]
            : [];
        },
      ),
    [row, planners, canControl, pinnedAt, m],
  );
  return (
    <ArrangementRow
      height={row.height}
      dragging={props.isDragging}
      lifted={props.isLifted}
      offset={props.offset}
    >
      {session ? (
        <>
          <Text numberOfLines={2} className="flex-1 text-base">
            {session.title}
          </Text>
          <DragHandle
            title={session.title}
            disabled={props.isLocked || !canControl}
            sectionActions={sectionActions}
            onSectionMove={(section) => {
              void moveSession(row.key, { section, targetKey: null, placement: "before" });
            }}
            canMoveUp={planner?.(row.key, "up") != null}
            canMoveDown={planner?.(row.key, "down") != null}
            onStep={(direction) => {
              void moveSession(row.key, direction);
            }}
            onStart={() => props.controls.start(row)}
            onMove={props.controls.move}
            onEnd={props.controls.end}
          />
        </>
      ) : null}
    </ArrangementRow>
  );
});

function ThreadArrangementSheet(props: { onClose: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const { appearance } = useAppearancePreferences();
  const { fontScale } = useWindowDimensions();
  const { rowHeight, headerHeight } = deriveThreadArrangementSizing({
    baseFontSize: appearance.baseFontSize,
    fontScale,
  });
  const queuedKeys = queuedRowKeys(new Set());
  const pendingOrder = usePendingSessionOrder();
  const dropBusy = useSessionDropBusy();
  const holding = useListened(solus.sessionList.placementChanges, solus.sessionList.isHolding);
  const hosts = useListened(hostRows.changes, hostRows.rows);
  const heldControlHosts = useRef<ReadonlySet<string>>(new Set());
  const controlHosts = useMemo(() => {
    const next = new Set(hosts.filter((host) => host.hasListControls).map((host) => host.hostId));
    const held = heldControlHosts.current;
    if (next.size !== held.size || [...next].some((hostId) => !held.has(hostId)))
      heldControlHosts.current = next;
    return heldControlHosts.current;
  }, [hosts]);
  const { workingShelfEnabled } = useThreadListV2ShelfPreferences();
  const [wakeAt, setWakeAt] = useState<number | null>(null);
  const hasWoken = useDeadlinePassed(wakeAt);
  const [readSections] = useState(createSectionsReader);
  const sections = useListened(solus.sessionList.placementChanges, () =>
    readSections(pendingOrder, queuedKeys, workingShelfEnabled, wakeAt, hasWoken),
  );
  if (sections.nextWakeAt !== wakeAt) setWakeAt(sections.nextWakeAt);
  const [expanded, setExpanded] = useState({ snoozed: false, settled: false });
  const [settledVisibleCount, setSettledVisibleCount] = useState(
    THREAD_LIST_V2_SETTLED_INITIAL_COUNT,
  );
  const planners = useMemo<Planners>(() => {
    const all = [...sections.pinned, ...sections.active, ...sections.snoozed, ...sections.settled];
    const planner = (section: "pinned" | "active") =>
      createSessionMovePlanner({
        ordered: sections[section],
        all,
        section,
        reorderableHostIds:
          section === "pinned" || !workingShelfEnabled ? controlHosts : new Set<string>(),
      });
    return { pinned: planner("pinned"), active: planner("active") };
  }, [sections, controlHosts, workingShelfEnabled]);
  const heldRows = useRef<readonly ArrangementRowItem[]>([]);
  const rows = useMemo(() => {
    heldRows.current = keepArrangementRows(
      heldRows.current,
      buildArrangementRows(sections, { expanded, settledVisibleCount, rowHeight, headerHeight }),
    );
    return heldRows.current;
  }, [sections, expanded, settledVisibleCount, rowHeight, headerHeight]);
  const list = useRef<LegendListRef>(null);
  const geometry = useRef({ height: 0, offset: 0 });
  const drag = useRef<Drag | null>(null);
  const frame = useRef<number | null>(null);
  const [preview, setPreview] = useState<Drag | null>(null);
  const [translateY] = useState(() => new Animated.Value(0));
  const latest = useRef({ rows, planners, controlHosts, start, update, end });
  // oxlint-disable-next-line react/refs -- The autoscroll rAF loop and the stable drag controls read the current rows, planners, and handlers.
  latest.current = { rows, planners, controlHosts, start, update, end };
  const [controls] = useState<DragControls>(() => ({
    start: (row) => latest.current.start(row),
    move: (translation) => latest.current.update(translation),
    end: (cancelled) => latest.current.end(cancelled),
  }));

  function stop() {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    drag.current = null;
    setPreview(null);
  }
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react/set-state-in-effect -- A changed session order cancels the in-progress drag and clears its preview; stop only touches refs and state setters.
    stop();
  }, [rows, planners]);
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  function update(translation: number) {
    const current = drag.current;
    if (current === null) return;
    current.translation = translation;
    const { height, offset } = geometry.current;
    const y = current.startY + translation;
    translateY.setValue(Math.max(0, Math.min(height - rowHeight, y - rowHeight / 2)));
    const contentY = Math.max(0, y + offset);
    const target =
      latest.current.rows.find((row) => contentY < row.offset + row.height) ??
      latest.current.rows.at(-1);
    let destination: Destination | null = null;
    if (
      target &&
      y >= 0 &&
      y <= height &&
      (target.section === "pinned" || target.section === "active" || target.section === "settled")
    ) {
      const candidate: Destination = {
        section: target.section,
        targetKey: target.kind === "session" ? target.key : null,
        placement:
          target.kind !== "session" || contentY < target.offset + target.height / 2
            ? "before"
            : "after",
      };
      if (target.section === "settled") {
        if (current.sourceSection !== "settled" && latest.current.controlHosts.has(current.hostId))
          destination = { section: "settled", targetKey: null, placement: "before" };
      } else if (latest.current.planners[target.section](current.key, candidate) !== null)
        destination = candidate;
    }
    if (
      current.destination?.targetKey !== destination?.targetKey ||
      current.destination?.section !== destination?.section ||
      current.destination?.placement !== destination?.placement
    ) {
      current.destination = destination;
      setPreview({ ...current });
    }
  }
  function start(row: ArrangementRowItem) {
    const session = solus.sessionList.row(row.key);
    if (row.kind !== "session" || !session || drag.current !== null) return;
    drag.current = {
      rows: latest.current.rows,
      sourceSection: row.section,
      key: row.key,
      hostId: session.hostId,
      title: session.title,
      startY: row.offset + row.height / 2 - geometry.current.offset,
      translation: 0,
      destination: null,
    };
    setPreview({ ...drag.current });
    update(0);
    // oxlint-disable-next-line react/purity -- runs in an event handler (oxc#27309)
    let last = performance.now();
    const tick = () => {
      const current = drag.current;
      if (!current) return;
      const timestamp = performance.now();
      const dt = Math.min(timestamp - last, 32);
      last = timestamp;
      const bounds = geometry.current;
      const y = current.startY + current.translation;
      const speed =
        y < 48
          ? -Math.min(1, (48 - y) / 48)
          : y > bounds.height - 48
            ? Math.min(1, (y - bounds.height + 48) / 48)
            : 0;
      const tail = latest.current.rows.at(-1);
      const maximum = Math.max(0, (tail ? tail.offset + tail.height : 0) - bounds.height);
      const offset = Math.max(0, Math.min(maximum, bounds.offset + speed * dt * 0.5));
      if (offset !== bounds.offset) {
        bounds.offset = offset;
        list.current?.scrollToOffset({ offset, animated: false });
        update(current.translation);
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }
  function end(cancelled: boolean) {
    const current = drag.current;
    if (cancelled || !current?.destination) {
      stop();
      return;
    }
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    drag.current = null;
    void moveSession(current.key, current.destination).finally(stop);
  }
  const visiblePreview = preview?.rows === rows ? preview : null;
  const sourceRow = visiblePreview ? rows.find((row) => row.key === visiblePreview.key) : undefined;
  const destination = visiblePreview?.destination;
  const targetRow = destination
    ? rows.find(
        (row) =>
          row.section === destination.section &&
          row.key === (destination.targetKey ?? destination.section),
      )
    : undefined;
  const insertionOffset = targetRow
    ? targetRow.offset +
      (targetRow.kind !== "session" || destination?.placement === "after" ? targetRow.height : 0)
    : sourceRow?.offset;
  const isLocked = dropBusy || pendingOrder !== null || holding;
  const hiddenSettledCount =
    sections.settled.length - Math.min(sections.settled.length, settledVisibleCount);
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={props.onClose}
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider style={{ flex: 1 }}>
          <View className="flex-1 bg-screen">
            <SafeAreaView style={{ flex: 1 }}>
              <SheetHeader
                presentation="inline"
                title={gt("Arrange threads")}
                onClose={props.onClose}
                accessibilityLabel={gt("Close arrange threads")}
              />
              <Text className="px-5 pb-3 text-sm text-foreground-muted">
                <T>Drag to reorder, pin, or settle. Changes save when you drop.</T>
              </Text>
              <View
                onLayout={(event) => {
                  geometry.current.height = event.nativeEvent.layout.height;
                }}
                className="flex-1"
                style={{ overflow: "hidden" }}
              >
                <LegendList
                  ref={list}
                  data={rows}
                  keyExtractor={(row) => row.key}
                  extraData={{
                    visiblePreview,
                    insertionOffset,
                    isLocked,
                    planners,
                    controlHosts,
                    sections,
                    expanded,
                    hiddenSettledCount,
                  }}
                  recycleItems={false}
                  scrollEnabled={visiblePreview === null}
                  onScroll={(event) => {
                    geometry.current.offset = event.nativeEvent.contentOffset.y;
                  }}
                  scrollEventThrottle={16}
                  getFixedItemSize={(row) => row.height}
                  renderItem={({ item }) => {
                    const offset =
                      sourceRow && insertionOffset !== undefined
                        ? threadDragGapOffset(
                            item.offset,
                            sourceRow.offset,
                            sourceRow.height,
                            insertionOffset,
                          )
                        : 0;
                    if (item.kind === "session")
                      return (
                        <ArrangementSessionRow
                          row={item}
                          offset={offset}
                          isLifted={item.key === sourceRow?.key}
                          isDragging={visiblePreview !== null}
                          isLocked={isLocked}
                          planners={planners}
                          controlHosts={controlHosts}
                          controls={controls}
                        />
                      );
                    return (
                      <ArrangementRow
                        height={item.height}
                        dragging={visiblePreview !== null}
                        lifted={false}
                        offset={offset}
                      >
                        {item.kind === "more" ? (
                          <Pressable
                            className="flex-1 justify-center self-stretch"
                            onPress={() => {
                              setSettledVisibleCount(
                                (count) => count + THREAD_LIST_V2_SETTLED_PAGE_COUNT,
                              );
                            }}
                          >
                            <Text className="text-sm text-foreground-muted">
                              {gt(
                                "{count, plural, one {Show more ({count} settled hidden)} other {Show more ({count} settled hidden)}}",
                                { count: hiddenSettledCount },
                              )}
                            </Text>
                          </Pressable>
                        ) : (
                          <Pressable
                            disabled={item.section === "pinned" || item.section === "active"}
                            className="flex-1 justify-center self-stretch"
                            onPress={() => {
                              const section = item.section;
                              if (section === "snoozed" || section === "settled")
                                setExpanded((value) => ({ ...value, [section]: !value[section] }));
                            }}
                          >
                            <Text className="text-sm font-t3-semibold text-foreground-muted">
                              {gt("{section} ({count})", {
                                section: m(SECTION_LABELS[item.section]),
                                count: sections[item.section].length,
                              })}
                            </Text>
                          </Pressable>
                        )}
                      </ArrangementRow>
                    );
                  }}
                />
                {visiblePreview ? (
                  <Animated.View
                    pointerEvents="none"
                    className="absolute left-5 right-5 justify-center rounded-xl border border-border bg-screen px-4"
                    style={{ top: 0, height: rowHeight, transform: [{ translateY }] }}
                  >
                    <Text
                      numberOfLines={visiblePreview.destination?.section ? 1 : 2}
                      className="text-base font-t3-medium"
                    >
                      {visiblePreview.title}
                    </Text>
                    {visiblePreview.destination?.section ? (
                      <Text className="text-xs text-foreground-muted">
                        {sessionDragAction(
                          visiblePreview.sourceSection,
                          visiblePreview.destination.section,
                          m,
                        )}
                      </Text>
                    ) : null}
                  </Animated.View>
                ) : null}
              </View>
            </SafeAreaView>
          </View>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}

export function ThreadArrangementHost() {
  const open = useSessionArrangementOpen();
  return open ? <ThreadArrangementSheet onClose={() => sessionOrder.setArrangementOpen(false)} /> : null;
}
