import { ScheduledTaskListView } from "../components/ScheduledTaskListView";
import { TaskEditor } from "./AutomationEditor";
import { useRef } from "react";
import { Alert, Pressable, View } from "react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { Automation } from "@solus/contracts/types";
import { resourceAllows } from "@solus/contracts/permissions";
import { SettingsRow } from "../components/SettingsRow";
import { SettingsSection } from "../components/SettingsSection";
import { AppText } from "../../../components/ui/AppText";
import { Menu } from "../../../components/ui/Menu";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useSettingsEnvironmentMenu } from "../components/SettingsEnvironmentFilterHeader";
import { useSolusSettingsFilter } from "../settings-environment-filter";
import { SettingsPage } from "../SettingsPages";
import { Note, useSettingsAction } from "../SettingsFeedback";
import { solus } from "../../../runtime";
import { useHostRead } from "../use-host-settings-read";
import { automationScheduleText } from "./automation-settings";

function TaskList({
  id,
  label,
  paths,
}: {
  id: string;
  label: string;
  paths: string[] | null;
}) {
  const state = useHostRead(solus.settingsReads.automations, id, null);
  const { busy, run } = useSettingsAction(state.refresh);
  const nav = useNavigation();
  const tasks = state.data?.filter(
    (t) => !t.archivedAt && (!paths || paths.includes(t.action.cwd)),
  );
  return (
    <SettingsSection title={label}>
      {tasks === undefined ? (
        <Note>{state.error ?? "Loading scheduled tasks…"}</Note>
      ) : (
        !tasks.length && <Note>No scheduled tasks.</Note>
      )}
      {tasks?.map((task) => {
        const canEdit = resourceAllows(task, "edit"),
          canRun = resourceAllows(task, "drive");
        return (
          <View
            key={task.id}
            className="flex-row items-center border-b border-border-subtle px-4 py-3"
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={"Edit " + task.name}
              className="flex-1 gap-1"
              onPress={() =>
                nav.navigate("SettingsScheduledTaskEdit", {
                  environmentId: id,
                  automationId: task.id,
                })
              }
            >
              <AppText textRole="body" className="text-foreground">
                {task.name}
              </AppText>
              <AppText className="text-foreground-muted">
                {automationScheduleText(task.trigger)}
                {task.lastRunStatus && " · Last run " + task.lastRunStatus}
                {!task.enabled
                  ? " · Paused"
                  : task.nextRunAt
                    ? " · Next " + new Date(task.nextRunAt).toLocaleString()
                    : ""}
              </AppText>
            </Pressable>
            <Menu
              actions={[
                { id: "edit", title: "Edit" },
                {
                  id: "run",
                  title: "Run now",
                  attributes: { disabled: busy || !canRun },
                },
                {
                  id: "toggle",
                  title: task.enabled ? "Pause" : "Resume",
                  attributes: { disabled: busy || !canEdit },
                },
                {
                  id: "delete",
                  title: "Delete",
                  attributes: { destructive: true, disabled: busy || !canEdit },
                },
              ]}
              onPressAction={({ nativeEvent: { event } }) => {
                if (event === "edit")
                  nav.navigate("SettingsScheduledTaskEdit", {
                    environmentId: id,
                    automationId: task.id,
                  });
                else if (event === "delete")
                  Alert.alert("Delete " + task.name + "?", undefined, [
                    { text: "Cancel" },
                    {
                      text: "Delete",
                      style: "destructive",
                      onPress: () => void run(() => state.api!.automationDelete(task.id)),
                    },
                  ]);
                else if (event === "toggle")
                  void run(() => state.api!.automationSetEnabled(task.id, !task.enabled));
                else if (event === "run") void run(() => state.api!.automationRun(task.id));
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={"Actions for " + task.name}
                className="h-11 w-11 items-center justify-center"
              >
                <SymbolView
                  name="ellipsis"
                  size={18}
                  tintColorClassName="accent-icon"
                  type="monochrome"
                />
              </Pressable>
            </Menu>
          </View>
        );
      })}
      {state.error && (
        <SettingsRow icon="arrow.clockwise" label="Try again" onPress={state.refresh} />
      )}
    </SettingsSection>
  );
}
export function ScheduledSettings() {
  const menu = useSettingsEnvironmentMenu(),
    nav = useNavigation();
  const { scopedHosts, selectedFolders, selectedFolderKey } = useSolusSettingsFilter();
  return (
    <ScheduledTaskListView
      disabled={!scopedHosts.length}
      menu={menu}
      onNew={() => nav.navigate("SettingsScheduledTaskNew")}
    >
      {!scopedHosts.length && <Note>Select a connected environment.</Note>}
      {scopedHosts.map((host) => (
        <TaskList
          key={host.hostId}
          id={host.hostId}
          label={host.hostName}
          paths={
            selectedFolderKey === null
              ? null
              : selectedFolders
                  .filter((folder) => folder.hostId === host.hostId)
                  .map((folder) => folder.folderPath)
          }
        />
      ))}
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
          (task.data?.automation === null ? "This task no longer exists." : "Loading scheduled task…")}
      </Note>
    </SettingsPage>
  );
}
export function NewScheduledSettings() {
  const { scopedHosts } = useSolusSettingsFilter();
  const initial = useRef<string | undefined>(undefined);
  if (!initial.current && scopedHosts[0]) initial.current = scopedHosts[0].hostId;
  return initial.current ? (
    <TaskEditor environmentId={initial.current} />
  ) : (
    <SettingsPage title="New scheduled task">
      <Note>Select a connected environment.</Note>
    </SettingsPage>
  );
}
