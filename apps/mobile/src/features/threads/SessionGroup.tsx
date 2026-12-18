import { sessionGroupPreview, SESSION_GROUP_PAGE_SIZE, urgentGroupStatus, type SessionGroupStatus } from "@solus/client-core/session-groups";
import { dotMarkOf, isUnread, shownStatusOf } from "@solus-mobile/features/sessions/session-list-rules";
import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import { useGT, useMessages } from "gt-react-native";
import { memo, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { solus } from "../../runtime";
import { listActions } from "./list-actions";
import { useSessionListRowScope } from "./session-list-row-scope";
import { DOT_MARK_LABEL, GROUP_GLYPHS, STATE_GLYPHS, STATUS_LABEL_BY_STATUS } from "./state-marks";
import { GroupStatusGlyph } from "./StateMark";
import { ThreadRowStatus } from "./thread-list-v2-items";
import { THREAD_LIST_ROW_LAYOUT } from "./threadListAnimations";

const reveal = FadeIn.duration(120).reduceMotion(ReduceMotion.System);
const hide = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

const ChildRow = memo(function ChildRow({ row, selected, parentTitle, hostId, depth }: {
  row: SessionRow;
  selected: boolean;
  parentTitle: string;
  hostId: string;
  depth: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const { onSelectSession } = useSessionListRowScope();
  const status = shownStatusOf(row);
  const dot = dotMarkOf(row, status);
  const glyph = STATUS_LABEL_BY_STATUS[status] ?? (isUnread(row) ? STATE_GLYPHS.done : undefined);
  const differentHost = row.hostId !== hostId;
  const label = [
    gt("{title}, started by {parentTitle}", { title: row.title, parentTitle }),
    differentHost && row.hostLabel,
    dot ? m(DOT_MARK_LABEL[dot]) : glyph && m(glyph.label),
  ].filter(Boolean).join(", ");
  const archive = gt("Archive");
  return (
    <Menu
      accessibilityLabel={label}
      actions={[{ id: "archive", title: archive, image: "archivebox" }]}
      shouldOpenOnLongPress
      onPressAction={() => void listActions.archive(row)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected }}
        accessibilityActions={[{ name: "archive", label: archive }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "archive") void listActions.archive(row);
        }}
        onPressIn={() => solus.pressSession(row.hostId, row.sessionId)}
        onPress={() => onSelectSession(row)}
        style={{ marginLeft: Math.min(4, depth - 1) * 14 }}
        className={`min-h-11 flex-row items-center gap-2 rounded-lg px-3 active:opacity-70 ${selected ? "bg-thread-selected" : ""}`}
      >
        <Text className={`flex-1 text-sm ${selected ? "font-medium text-thread-selected-foreground" : "text-foreground"}`} numberOfLines={1}>
          {row.title}
        </Text>
        {differentHost && <Text numberOfLines={1} className="max-w-28 text-xs text-foreground-muted">{row.hostLabel}</Text>}
        {dot ? (
          <ThreadRowStatus inSessionGroup environmentId={row.hostId} selected={selected} value={{ kind: "dot", mark: dot, goalLabel: null, startedAt: null }} />
        ) : glyph ? (
          <ThreadRowStatus environmentId={row.hostId} selected={selected} value={{ kind: "glyph", glyph }} />
        ) : null}
      </Pressable>
    </Menu>
  );
});

export function SessionGroup({ row, selectedKey, query }: { row: SessionRow; selectedKey: string | null; query: string }) {
  const groups = solus.sessionList.sessionGroups;
  const subscribe = useCallback((listener: () => void) => groups.changes.subscribe(row.key, listener), [groups, row.key]);
  const children = useSyncExternalStore(subscribe, () => groups.children(row.key));
  const open = useSyncExternalStore(subscribe, () => groups.isOpen(row.key));
  const gt = useGT();
  const m = useMessages();
  const [limit, setLimit] = useState(SESSION_GROUP_PAGE_SIZE);
  const [override, setOverride] = useState<{ query: string; open: boolean } | null>(null);
  useEffect(() => { setOverride(null); }, [query]);
  const matches = (child: SessionRow) => !!query && child.title.toLocaleLowerCase().includes(query);
  const expanded = override?.query === query ? override.open : open || children.some(matches);
  const status = expanded ? null : children.reduce<SessionGroupStatus | null>(
    (current, child) => urgentGroupStatus(current, child.placement.groupStatus), null,
  );
  if (!children.length) return null;
  const selected = children.find(child => child.key === selectedKey);
  const urgent = (child: SessionRow) => !!STATUS_LABEL_BY_STATUS[shownStatusOf(child)];
  const preview = expanded ? sessionGroupPreview(
    children, child => child.sessionId, child => child.record.parentSessionId,
    child => child === selected || urgent(child) || matches(child), limit,
  ) : null;
  const count = children.length;
  const label = count === 1 ? gt("1 child session") : gt("{count} child sessions", { count });
  const summary = status ? GROUP_GLYPHS[status] : null;
  return (
    <Animated.View layout={query ? undefined : THREAD_LIST_ROW_LAYOUT} className="mx-3 mb-1 overflow-hidden">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={[label, !expanded && selected?.title, summary && m(summary.label)].filter(Boolean).join(", ")}
        onPress={() => {
          if (!expanded) listActions.acknowledgeSelection(row, "expand");
          setLimit(SESSION_GROUP_PAGE_SIZE);
          if (query) setOverride({ query, open: !expanded });
          else groups.setOpen(row.key, !expanded);
        }}
        className="min-h-11 flex-row items-center gap-2 rounded-lg px-2 active:opacity-70"
      >
        <SymbolView name={expanded ? "chevron.down" : "chevron.right"} size={13} tintColorClassName="accent-foreground-muted" />
        <Text className="text-sm text-foreground-muted">{summary ? gt("Child sessions") : label}</Text>
        {!expanded && selected && (
          <Text className="flex-1 text-sm font-medium text-foreground" numberOfLines={1}>{selected.title}</Text>
        )}
        {summary && (
          <View className="ml-auto"><GroupStatusGlyph glyph={summary} /></View>
        )}
      </Pressable>
      {preview && (
        <Animated.View entering={query ? undefined : reveal} exiting={query ? undefined : hide} className="ml-3 border-l border-border pl-1">
          {preview.rows.map(({ child, depth, parent }) => (
            <ChildRow key={child.key} row={child} depth={depth} parentTitle={parent?.title ?? row.title} hostId={row.hostId} selected={selected === child} />
          ))}
          {preview.hiddenCount > 0 && (
            <Pressable accessibilityRole="button" className="min-h-11 justify-center px-3" onPress={() => setLimit(preview.rows.length + SESSION_GROUP_PAGE_SIZE)}>
              <Text className="text-sm text-foreground-muted">{gt("Show more ({count} hidden)", { count: preview.hiddenCount })}</Text>
            </Pressable>
          )}
        </Animated.View>
      )}
    </Animated.View>
  );
}
