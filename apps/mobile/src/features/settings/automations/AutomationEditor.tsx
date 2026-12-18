import { AutomationTarget } from "./AutomationTarget";
import { useHostDisplay } from "../../../lib/use-host-display";
import {
  WeeklyScheduleFields,
  OnceScheduleFields,
} from "../components/ScheduledTaskTimeFields";
import { useListened } from "@solus-mobile/app/app-context";
import { automationModelDrafts } from "./AutomationModelPicker";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { ScheduledTaskPromptField } from "../components/ScheduledTaskPromptField";
import { useVoiceInputController } from "../../voice-input/useVoiceInputController";
import { useRoute } from "@react-navigation/native";
import { newSessionModel, selectModel } from "@solus-mobile/features/conversation/lib/run-settings";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, View } from "react-native";
import { useNavigation, useFocusEffect, usePreventRemove } from "@react-navigation/native";
import type { Automation, AutomationTrigger, AgentId } from "@solus/contracts/types";
import { isChat } from "@solus/contracts/chat";
import { resourceAllows } from "@solus/contracts/permissions";
import { modelChoices } from "@solus-mobile/features/conversation/lib/run-settings";
import { SettingsSection } from "../components/SettingsSection";
import { SettingsSwitchRow } from "../components/SettingsSwitchRow";
import { FormField, SelectRow } from "../components/ScheduledTaskFields";
import { useSolusSettingsFilter } from "../settings-environment-filter";
import { folderChoices, hostRows } from "../../layout/workspace/host-stores";
import {
  ScheduledTaskDetails,
  ScheduledTaskEditor,
} from "../components/ScheduledTaskEditor";
import { useSettingsAction } from "../SettingsFeedback";
import { solus } from "../../../runtime";
import { automationEditPatch, editedTrigger, weeklySchedule } from "./automation-settings";

export function TaskEditor({
  environmentId,
  task: openedTask,
  initialCwd,
}: {
  environmentId: string;
  initialCwd?: string;
  task?: Automation;
}) {
  const display = useHostDisplay();
  const [task] = useState(openedTask);
  const nav = useNavigation();
  const { scopedHosts, selectedFolders } = useSolusSettingsFilter();
  const [host, setHost] = useState(environmentId);
  const hostRow = useListened(hostRows.changes, () => hostRows.row(host));
  const folders = useListened(folderChoices.changes, () => folderChoices.choicesOf(host));
  const defaultCwd = (id: string) =>
    selectedFolders.find((folder) => folder.hostId === id)?.folderPath ??
    folderChoices.choicesOf(id)[0]?.folder.path ??
    "";
  const [targetSessionId, setTargetSessionId] = useState(task?.action.targetSessionId ?? "");
  const [delivery, setDelivery] = useState<"queue" | "steer">(task?.action.delivery ?? "queue");
  const supportsTargets = useListened(solus.connections.changes, () =>
    solus.connections.existing(host)?.facts.value("capabilities")?.automationTargets === true,
  );
  const [gateScript, setGateScript] = useState(task?.action.gateScript ?? "");
  const [gateTimeout, setGateTimeout] = useState(String(task?.action.gateTimeoutSeconds ?? 60));
  const [cwd, setCwd] = useState(task?.action.cwd ?? initialCwd ?? defaultCwd(host));
  const [title, setTitle] = useState(task?.name ?? ""),
    [prompt, setPrompt] = useState(task?.action.prompt ?? "");
  const [provider, setProvider] = useState<AgentId>(
    task?.action.agentProvider ?? solus.personal.current().activeAgent,
  );
  const [model, setModel] = useState(
    task ? (task.action.modelId ?? "") : (solus.personal.current().defaultModels[provider] ?? ""),
  );
  const [reasoningEffort, setReasoningEffort] = useState(
    () =>
      task?.action.reasoningEffort ??
      (model
        ? selectModel(provider, model, solus.personal.runSettings())
        : newSessionModel(provider, solus.personal.runSettings())
      ).reasoningEffort,
  );
  const [fastMode, setFastMode] = useState(task?.action.fastMode ?? false);
  const [enabled, setEnabled] = useState(task?.enabled ?? true),
    [worktree, setWorktree] = useState(task?.action.useWorktree ?? false);
  const [mode, setMode] = useState<AutomationTrigger["type"]>(task?.trigger.type ?? "cron");
  const [interval, setIntervalValue] = useState(
    String(task?.trigger.type === "interval" ? task.trigger.everyMinutes : 15),
  );
  const [cron, setCron] = useState(
    task?.trigger.type === "cron" ? task.trigger.expr : "0 9 * * 1-5",
  );
  const [zone, setZone] = useState(
    task?.trigger.type === "cron"
      ? (task.trigger.timezone ?? "")
      : Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const [once, setOnce] = useState(
    () => new Date(task?.trigger.type === "once" ? task.trigger.runAt : Date.now() + 3600000),
  );
  const [customCron, setCustomCron] = useState(
    task?.trigger.type === "cron" && !weeklySchedule(task.trigger.expr),
  );
  const weekly = weeklySchedule(cron);
  const [dirty, setDirty] = useState(false),
    saved = useRef(false);
  const { busy, run } = useSettingsAction();
  usePreventRemove(dirty, ({ data }) => {
    if (saved.current) {
      nav.dispatch(data.action);
      return;
    }
    if (!busy)
      Alert.alert("Discard changes?", "Your unsaved changes will be lost.", [
        { text: "Keep editing" },
        {
          text: "Discard",
          style: "destructive",
          onPress: () => nav.dispatch(data.action),
        },
      ]);
  });
  const change =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setDirty(true);
      set(value);
    };
  const modelList = modelChoices(provider, model);
  const modelItems = [{ id: "", label: "Provider default" }, ...modelList];
  if (model && !modelItems.some((m) => m.id === model))
    modelItems.push({ id: model, label: model });
  const canSave = hostRow?.readiness === "ready" && (!task || resourceAllows(task, "edit"));
  const canEditGate = !busy && canSave && (!task?.role || task.role === "owner");
  const route = useRoute();
  const [permissions, setPermissions] = useState(
    task?.executionPreferences?.preferences.defaultPermissionMode ??
      solus.personal.current().defaultPermissionMode,
  );
  useFocusEffect(
    useCallback(() => {
      const takePicked = () => {
        const picked = automationModelDrafts.take(route.key);
        if (!picked) return;
        if (
          picked.provider !== provider ||
          picked.model !== model ||
          picked.reasoningEffort !== reasoningEffort ||
          picked.fastMode !== fastMode ||
          picked.prompt !== prompt ||
          picked.permissions !== permissions
        )
          setDirty(true);
        setProvider(picked.provider);
        setModel(picked.model);
        setReasoningEffort(picked.reasoningEffort);
        setFastMode(picked.fastMode);
        setPrompt(picked.prompt);
        setPermissions(picked.permissions);
      };
      takePicked();
      return automationModelDrafts.subscribe(route.key, takePicked);
    }, [route.key, provider, model, reasoningEffort, fastMode, prompt, permissions]),
  );
  useEffect(() => () => automationModelDrafts.close(route.key), [route.key]);
  const [selection, setSelection] = useState({
    start: prompt.length,
    end: prompt.length,
  });
  const voiceInput = useVoiceInputController({
    ownerKey: route.key + host,
    label: title || "Scheduled task",
    selection,
    onChangeSelection: setSelection,
    readDraftMessage: () => prompt,
    onChangeDraftMessage: change(setPrompt),
    disabled: busy,
  });
  const save = () =>
    run(async () => {
      const api = solus.connections.connection(host)?.api;
      if (!canSave || !api) throw new Error("Reconnect to the environment to save.");
      if (targetSessionId && !supportsTargets) throw new Error("Update this host to target a session.");
      if (!title.trim() || !prompt.trim() || (!cwd && !targetSessionId))
        throw new Error("Enter a name, prompt and project.");
      const trigger = editedTrigger(
        mode,
        mode === "cron" ? cron : mode === "once" ? once.toISOString() : interval,
        zone,
        task?.trigger,
      );
      const action = {
        prompt: prompt.trim(),
        gateScript: gateScript.trim() || null,
        gateTimeoutSeconds: Number(gateTimeout),
        agentProvider: provider,
        modelId: model || null,
        reasoningEffort,
        fastMode,
        cwd: cwd || "~",
        targetSessionId: targetSessionId || null,
        ...(targetSessionId && { delivery }),
        useWorktree: !targetSessionId && worktree,
      };
      if (task) {
        if (
          !(await api.automationUpdate(task.id, {
            ...automationEditPatch(task, { name: title.trim(), enabled, trigger, action }),
            ...(permissions !==
            (task.executionPreferences?.preferences.defaultPermissionMode ??
              solus.personal.current().defaultPermissionMode)
              ? {
                  executionPreferences: {
                    ...(task.executionPreferences?.preferences ??
                      solus.personal.executionPreferences()),
                    defaultPermissionMode: permissions,
                  },
                }
              : {}),
          }))
        )
          throw new Error("This task no longer exists.");
      } else
        await api.automationCreate(
          title.trim(),
          { ...action, fastMode: fastMode || undefined },
          enabled,
          trigger,
          {
            ...solus.personal.executionPreferences(),
            defaultPermissionMode: permissions,
          },
        );
      saved.current = true;
      nav.goBack();
    });
  return (
    <ScheduledTaskEditor
      title={task ? "Edit scheduled task" : "New scheduled task"}
      guardBack={dirty}
    >
      <ScheduledTaskDetails
        host={{
          value: hostRow?.label ?? host,
          actions: task
            ? []
            : display.rows(scopedHosts, (entry) => entry.hostId).map((entry) => ({
                id: entry.hostId,
                title: entry.hostName,
              })),
          onSelect: (id) => {
            const chosen = scopedHosts.find((entry) => entry.hostId === id);
            if (chosen) {
              change(setHost)(chosen.hostId);
              setCwd(defaultCwd(id));
              setTargetSessionId("");
              setDelivery("queue");
            }
          },
        }}
        name={{ value: title, onChange: change(setTitle), disabled: busy }}
        target={(supportsTargets || targetSessionId) ? (
          <AutomationTarget
            hostId={host}
            organizationId={task?.organizationId}
            targetSessionId={targetSessionId}
            delivery={delivery}
            disabled={!canEditGate || !supportsTargets}
            onChange={(id, mode) => {
              change(setTargetSessionId)(id);
              setDelivery(mode);
            }}
          />
        ) : null}
        project={targetSessionId ? null : {
          value: isChat(cwd) ? "Chat" : folders.find((choice) => choice.folder.path === cwd)?.folder.folderName ?? cwd,
          actions: folders.map((choice) => ({
            id: choice.folder.path,
            title: choice.folder.folderName,
          })),
          onSelect: change(setCwd),
        }}
        model={targetSessionId ? null : {
          value: modelItems.find((m) => m.id === model)?.label ?? model,
          onPress: () => {
            automationModelDrafts.open(route.key, {
              hostId: host,
              cwd,
              organizationId: task?.organizationId ?? solus.account.organizationId,
              provider,
              model,
              reasoningEffort,
              fastMode,
              prompt,
              permissions,
            });
            nav.navigate("SettingsScheduledTaskModel", {
              editorKey: route.key,
            });
          },
          disabled: busy || voiceInput.blocksSubmission,
        }}
        preRunScript={
          <>
            <FormField
              label="Pre-run script (optional)"
              borderTop
              multiline
              monospace
              value={gateScript}
              onChange={change(setGateScript)}
              disabled={!canEditGate}
            />
            <Text className="px-4 pb-3 text-sm text-foreground-muted">
              Used only for scheduled runs. Exit 0 starts the agent. Any other exit skips the run.
              Keep a value between runs in the SOLUS_GATE_STATE_FILE file.
            </Text>
            {gateScript.trim() !== "" && (
              <FormField
                label="Stop the script after (seconds)"
                borderTop
                value={gateTimeout}
                keyboardType="number-pad"
                onChange={change(setGateTimeout)}
                disabled={!canEditGate}
              />
            )}
          </>
        }
        prompt={
          <ScheduledTaskPromptField
            value={prompt}
            onChange={change(setPrompt)}
            selection={selection}
            onChangeSelection={setSelection}
            disabled={busy}
            voiceInput={voiceInput}
          />
        }
      />
      <SettingsSection>
        <SettingsSwitchRow label="Enabled" value={enabled} onValueChange={change(setEnabled)} />
        {!targetSessionId && (
          <SettingsSwitchRow
            label="Run in a new worktree"
            value={worktree}
            onValueChange={change(setWorktree)}
          />
        )}
      </SettingsSection>
      <SettingsSection title="Schedule">
        <View className="px-4 py-3">
          <SegmentedControl
            variant="card"
            selected={mode}
            options={
              [
                { value: "manual", label: "Manual" },
                { value: "once", label: "Once" },
                { value: "interval", label: "Interval" },
                { value: "cron", label: "Schedule" },
              ] as const
            }
            onSelect={change(setMode)}
          />
        </View>
        {mode === "interval" && (
          <FormField
            label="Every (minutes)"
            value={interval}
            keyboardType="number-pad"
            onChange={change(setIntervalValue)}
          />
        )}
        {mode === "cron" && (
          <>
            <SelectRow
              label="Schedule type"
              value={customCron ? "Custom cron" : "Fixed time"}
              actions={[
                { id: "fixed", title: "Fixed time" },
                { id: "custom", title: "Custom cron" },
              ]}
              onSelect={(id) => {
                if (id === "fixed" && !weekly) change(setCron)("0 9 * * 1-5");
                setCustomCron(id === "custom");
              }}
            />
            {!customCron && weekly ? (
              <WeeklyScheduleFields
                runAtZone={zone}
                timeOfDay={
                  String(weekly.hour).padStart(2, "0") +
                  ":" +
                  String(weekly.minute).padStart(2, "0")
                }
                weekdays={weekly.days.split(",").map(Number)}
                onTimeChange={(time) => {
                  const [hour, minute] = time.split(":").map(Number);
                  change(setCron)(minute + " " + hour + " * * " + weekly.days);
                }}
                onDaysChange={(days) => {
                  if (days.length)
                    change(setCron)(
                      weekly.minute +
                        " " +
                        weekly.hour +
                        " * * " +
                        days.sort((a, b) => a - b).join(","),
                    );
                }}
              />
            ) : (
              <FormField label="Cron schedule" value={cron} onChange={change(setCron)} />
            )}
            <FormField label="Time zone" value={zone} onChange={change(setZone)} />
          </>
        )}
        {mode === "once" && <OnceScheduleFields runAt={once} onChange={change(setOnce)} />}
      </SettingsSection>
      <Button
        label={busy ? "Saving…" : task ? "Save changes" : "Create scheduled task"}
        disabled={
          !canSave || busy || voiceInput.blocksSubmission || !title.trim() || !prompt.trim() || (!cwd && !targetSessionId)
        }
        onPress={() => void save()}
      />
    </ScheduledTaskEditor>
  );
}
