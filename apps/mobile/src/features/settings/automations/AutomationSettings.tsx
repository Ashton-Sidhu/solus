import { ScheduledTaskListView } from "../components/ScheduledTaskListView";
import { TaskEditor } from "./AutomationEditor";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, FlatList, Pressable, View } from "react-native";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { Automation, AutomationTriggerType } from "@solus/contracts/types";
import { syncAccountKey } from "@solus/client-core/document-sync";
import { resourceAllows } from "@solus/contracts/permissions";
import { SettingsRow } from "../components/SettingsRow";

import { AppText } from "../../../components/ui/AppText";
import { Menu } from "../../../components/ui/Menu";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHostQueryStates } from "@solus-mobile/app/use-host-query";
import { shownValue } from "@solus-mobile/lib/host-query";
import {
  automationList,
  automationNextRun,
  automationRunLabel,
  automationRunState,
  deleteAutomationSelection,
  updateAutomationSelection,
  type AutomationListItem,
  type AutomationSort,
  type AutomationView,
} from "@solus/client-core/automation-list";
import { relativeTime } from "../../../lib/time";
import { DotMatrix } from "../../../components/ui/DotMatrix";
import { STATE_GLYPHS } from "../../threads/state-marks";
import { useSolusSettingsFilter } from "../settings-environment-filter";
import { SettingsPage } from "../SettingsPages";
import { Note, useSettingsAction } from "../SettingsFeedback";
import { solus } from "../../../runtime";
import { useHostRead } from "../use-host-settings-read";
import { automationScheduleText } from "./automation-settings";

function RunStatus({ task }: { task: Automation }) {
  const status = automationRunState(task);
  if (!status) return null;
  if (status === "queued")
    return <SymbolView name="clock" size={15} tintColorClassName="accent-icon-muted" />;
  if (status === "running")
    return <DotMatrix mark="working" dotClassName="bg-adaptive-slate-600-400" />;
  if (status === "failed" || status === "succeeded") {
    const glyph = status === "failed" ? STATE_GLYPHS.failed : STATE_GLYPHS.done;
    return <SymbolView name={glyph.icon} size={15} tintColorClassName={glyph.iconTintClassName} />;
  }
  return <SymbolView name="stop.fill" size={13} tintColorClassName="accent-icon-muted" />;
}

function hostApi(hostId: string) {
  const connection = solus.connections.existing(hostId);
  if (connection?.state.readiness !== "ready") throw new Error("Reconnect to this host.");
  return connection.api;
}

function rowKey(item: AutomationListItem) {
  return item.hostId + "/" + item.automation.id;
}

export function ScheduledSettings() {
  const nav = useNavigation();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { scopedHosts, selectedFolders, folders, selectedFolderKey, selectFolder, selectAll } =
    useSolusSettingsFilter();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<AutomationSort>("last");
  const [view, setView] = useState<AutomationView>("all");
  const [trigger, setTrigger] = useState<AutomationTriggerType>();
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [now, setNow] = useState(Date.now);
  const list = useRef<FlatList<AutomationListItem>>(null);
  const source = solus.settingsReads.automations;
  const hostIds = scopedHosts.map((h) => h.hostId).join("\n");
  const ids = useMemo(() => (hostIds ? hostIds.split("\n") : []), [hostIds]);
  const keys = ids.map((id) => source.key(id, null));
  const states = useHostQueryStates(source, focused ? keys : []);
  const refresh = () => {
    for (const key of keys) void source.refresh(key);
  };
  const { run, busy } = useSettingsAction(refresh);
  const path = selectedFolders[0]?.folderPath;
  const items = useMemo(() => {
    const names = new Map(folders.map((f) => [f.hostId + "\n" + f.folderPath, f.folderName]));
    return states.flatMap((state, index) => {
      const hostId = ids[index]!;
      return (shownValue(state) ?? [])
        .filter((task) => !path || task.action.cwd === path)
        .map((automation) => {
          const cwd = automation.action.cwd;
          return {
            automation,
            hostId,
            project: names.get(hostId + "\n" + cwd) ?? (cwd.split(/[\\/]/).pop() || cwd),
          };
        });
    });
  }, [states, ids, folders, path]);
  const { rows, counts } = useMemo(
    () => automationList(items, query, view, sort, trigger),
    [items, query, view, sort, trigger],
  );
  const checked = selection
    ? rows.filter((row) => selection.has(rowKey(row)) && resourceAllows(row.automation, "edit"))
    : [];
  const starred = checked.every((row) => row.automation.favorite);
  const pause = checked.some((row) => row.automation.enabled);
  const loading = states.some((s) => s.kind === "loading" || s.kind === "idle");
  const failed = states.some((s) => s.kind === "failed");

  useEffect(() => {
    if (!focused) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [focused]);
  useEffect(() => {
    list.current?.scrollToOffset({ offset: 0, animated: false });
    setSelection(null);
  }, [query, view, sort, trigger, hostIds, selectedFolderKey]);

  function toggle(row: AutomationListItem) {
    if (!resourceAllows(row.automation, "edit") || busy) return;
    const next = new Set(selection);
    const key = rowKey(row);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelection(next);
  }

  function bulk(field: "favorite" | "enabled", value: boolean) {
    void run(async () => {
      const failures = await updateAutomationSelection(
        checked,
        field,
        value,
        async ({ automation, hostId }) => {
          const api = hostApi(hostId);
          if (field === "favorite") await api.automationUpdate(automation.id, { favorite: value });
          else await api.automationSetEnabled(automation.id, value);
        },
      );
      finishBulk(failures, "update");
    });
  }

  function finishBulk(failures: Set<AutomationListItem>, action: "update" | "delete") {
    setSelection((current) =>
      current !== selection
        ? current
        : failures.size
          ? new Set(Array.from(failures, rowKey))
          : null,
    );
    if (failures.size) {
      refresh();
      throw new Error(`Could not ${action} ${failures.size} of ${checked.length} automations.`);
    }
  }

  function confirmDelete() {
    const account = syncAccountKey(solus.account.syncAccount ?? null);
    const organization = solus.account.organizationId;
    Alert.alert(
      checked.length === 1 && checked[0]
        ? `Delete ${checked[0].automation.name}?`
        : `Delete ${checked.length} automations?`,
      "This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => void run(async () => {
            const failures = await deleteAutomationSelection(checked, ({ hostId, automation }) => {
              if (syncAccountKey(solus.account.syncAccount ?? null) !== account || solus.account.organizationId !== organization)
                throw new Error("Account or organization changed.");
              return hostApi(hostId).automationDelete(automation.id);
            });
            finishBulk(failures, "delete");
          }),
        },
      ],
    );
  }

  function actionsFor({ automation: task, hostId }: AutomationListItem, edit: () => void) {
    const canEdit = resourceAllows(task, "edit");
    const running = task.lastRunStatus === "running";
    return (
      <Menu
        actions={[
          { id: "edit", title: "Edit" },
          {
            id: "star",
            title: task.favorite ? "Unstar" : "Star",
            attributes: { disabled: busy || !canEdit },
          },
          {
            id: "run",
            title: running ? "Stop run" : "Run now",
            attributes: {
              disabled: busy || !resourceAllows(task, "drive") || (!running && !task.enabled),
            },
          },
          {
            id: "toggle",
            title: task.enabled ? "Pause" : "Resume",
            attributes: { disabled: busy || !canEdit || !!task.archivedAt },
          },
          {
            id: "delete",
            title: "Delete",
            attributes: { destructive: true, disabled: busy || !canEdit },
          },
        ]}
        onPressAction={({ nativeEvent: { event } }) => {
          if (event === "edit") edit();
          if (event === "delete")
            Alert.alert("Delete " + task.name + "?", undefined, [
              { text: "Cancel" },
              {
                text: "Delete",
                style: "destructive",
                onPress: () => void run(() => hostApi(hostId).automationDelete(task.id)),
              },
            ]);
          if (event === "toggle")
            void run(() => hostApi(hostId).automationSetEnabled(task.id, !task.enabled));
          if (event === "star")
            void run(() => hostApi(hostId).automationUpdate(task.id, { favorite: !task.favorite }));
          if (event === "run")
            void run(async () => {
              if (running) await hostApi(hostId).automationCancel(task.id);
              else await hostApi(hostId).automationRun(task.id);
            });
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={"Actions for " + task.name}
          className="h-11 w-9 items-center justify-center"
        >
          <SymbolView name="ellipsis" size={17} tintColorClassName="accent-icon-muted" />
        </Pressable>
      </Menu>
    );
  }

  function renderRow({ item }: { item: AutomationListItem }) {
    const { automation: task, hostId } = item;
    const edit = () =>
      nav.navigate("SettingsScheduledTaskEdit", { environmentId: hostId, automationId: task.id });
    const canEdit = resourceAllows(task, "edit");
    const selected = selection?.has(rowKey(item));
    const next = automationNextRun(task, now);
    return (
      <View className={`flex-row items-center rounded-xl pl-2 ${selected ? "bg-subtle" : ""}`}>
        <Pressable
          accessibilityRole={selection ? "checkbox" : "button"}
          accessibilityState={{ checked: selected, disabled: !!selection && !canEdit }}
          accessibilityLabel={[
            task.name,
            item.project,
            automationScheduleText(task.trigger),
            automationRunLabel(task),
            next,
            view === "failed" && task.lastRunError,
          ]
            .filter(Boolean)
            .join(", ")}
          className="min-h-[70px] flex-1 flex-row items-center gap-3 py-3"
          onPress={() => (selection ? toggle(item) : edit())}
          onLongPress={() => toggle(item)}
        >
          {selection && (
            <View className="size-5 items-center justify-center rounded-md border border-input-border">
              {selected && (
                <SymbolView name="checkmark" size={15} tintColorClassName="accent-foreground" />
              )}
            </View>
          )}
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row items-center gap-2">
              <AppText className="shrink font-t3-medium text-foreground" numberOfLines={1}>
                {task.name}
              </AppText>
              {task.favorite && (
                <SymbolView
                  name="star.fill"
                  size={14}
                  tintColorClassName="accent-warning-foreground"
                />
              )}
              <View className="ml-auto flex-row items-center gap-1.5">
                <RunStatus task={task} />
                <AppText className="text-sm text-foreground-muted">
                  {task.lastRunAt ? relativeTime(task.lastRunAt, now) : "—"}
                </AppText>
              </View>
            </View>
            <View className="flex-row justify-between gap-2">
              <AppText className="shrink text-sm text-foreground-muted" numberOfLines={1}>
                {item.project}
              </AppText>
              <AppText className="text-sm text-foreground-muted">
                {next.startsWith("In ") ? "Next " + next.toLowerCase() : next}
              </AppText>
            </View>
            {view === "failed" && task.lastRunError && (
              <AppText className="text-sm text-foreground-muted" numberOfLines={1}>
                {task.lastRunError}
              </AppText>
            )}
          </View>
        </Pressable>
        {!selection && actionsFor(item, edit)}
      </View>
    );
  }

  return (
    <ScheduledTaskListView
      disabled={!ids.length}
      onNew={() => nav.navigate("SettingsScheduledTaskNew")}
      selecting={!!selection}
      onSelect={() => setSelection(selection ? null : new Set())}
      query={query}
      onQuery={setQuery}
      sort={sort}
      onSort={setSort}
      view={view}
      onView={setView}
      trigger={trigger}
      onTrigger={setTrigger}
      counts={counts}
    >
      {failed && (
        <SettingsRow
          icon="arrow.clockwise"
          label="Some schedules may be out of date. Retry"
          onPress={refresh}
        />
      )}
      <FlatList
        ref={list}
        data={rows}
        keyExtractor={rowKey}
        renderItem={renderRow}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onRefresh={refresh}
        refreshing={loading && items.length > 0}
        contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: insets.bottom + (checked.length ? 144 : 100) }}
        ListEmptyComponent={
          !ids.length ? (
            <Note>Select a connected environment.</Note>
          ) : loading ? (
            <Note>Loading automations…</Note>
          ) : failed ? undefined : query || trigger || view !== "all" || selectedFolderKey ? (
            <SettingsRow
              icon="arrow.clockwise"
              label="No matches. Clear filters"
              onPress={() => {
                setQuery("");
                setView("all");
                setTrigger(undefined);
                selectFolder(null);
                selectAll();
              }}
            />
          ) : (
            <Note>No automations yet.</Note>
          )
        }
      />
      {checked.length > 0 && (
        <View
          style={{ bottom: Math.max(insets.bottom, 16) }}
          className="absolute inset-x-4 flex-row flex-wrap items-center justify-between gap-3 rounded-2xl bg-grouped-card p-4 shadow-lg"
        >
          <View className="w-full flex-row items-center justify-between">
            <AppText className="text-foreground">{checked.length} selected</AppText>
            <Pressable accessibilityRole="button" hitSlop={6} onPress={() => setSelection(null)}>
              <AppText className="text-foreground-muted">Clear</AppText>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            hitSlop={6}
            onPress={() => bulk("favorite", !starred)}
          >
            <AppText className="text-foreground">{starred ? "Unstar" : "Star"}</AppText>
          </Pressable>
          {view !== "archived" && (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              hitSlop={6}
              onPress={() => bulk("enabled", !pause)}
            >
              <AppText className="text-foreground">{pause ? "Pause" : "Resume"}</AppText>
            </Pressable>
          )}
          <Pressable accessibilityRole="button" disabled={busy} hitSlop={6} onPress={confirmDelete}>
            <AppText className="text-danger-foreground">Delete</AppText>
          </Pressable>
        </View>
      )}
    </ScheduledTaskListView>
  );
}

export function EditScheduledSettings({
  route,
}: StaticScreenProps<{ environmentId: string; automationId: string }>) {
  const { environmentId, automationId } = route.params;
  const task = useHostRead(solus.settingsReads.automation, environmentId, automationId);
  const opened = useRef<Automation | null>(null);
  if (task.data !== undefined) opened.current = task.data.automation;
  return opened.current?.id === automationId ? (
    <TaskEditor key={automationId} environmentId={environmentId} task={opened.current} />
  ) : (
    <SettingsPage title="Scheduled task">
      <Note>
        {task.error ??
          (task.data?.automation === null
            ? "This task no longer exists."
            : "Loading scheduled task…")}
      </Note>
    </SettingsPage>
  );
}
