import { StackActions, useNavigation } from "@react-navigation/native";
import { useState } from "react";
import { ActivityIndicator, Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NEW_CHAT_DIRECTORY } from "@solus/contracts/chat";
import { automationDraftSessionRequest } from "@solus/client-core/automation-draft-session";
import {
  AUTOMATION_TEMPLATES,
  automationTemplateAction,
  draftAutomationPrompt,
  type AutomationTemplate,
} from "@solus/client-core/automation-templates";
import { newSessionModel } from "@solus-mobile/features/conversation/lib/run-settings";
import { useListened } from "@solus-mobile/app/app-context";
import { AppText } from "../../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { Menu } from "../../../components/ui/Menu";
import { solus } from "../../../runtime";
import { useOpenThreadLink } from "../../threads/useOpenThreadLink";
import { SettingsScreen } from "../components/SettingsScreen";
import { Note, useSettingsAction } from "../SettingsFeedback";
import { useSolusSettingsFilter, type SettingsFolder } from "../settings-environment-filter";
import { agentForProject } from "@solus/contracts/provider-instance-models";
import { runnableAutomationAgent } from "@solus/client-core/model-picker-agents";
import { useHostRead } from "../use-host-settings-read";
import { TaskEditor } from "./AutomationEditor";

const icons = {
  book: "doc.text",
  notes: "square.and.pencil",
  report: "chart.bar.xaxis",
  diagram: "flowchart",
  tests: "flask",
  package: "cube",
  computer: "desktopcomputer",
} satisfies Record<AutomationTemplate["icon"], AppSymbolName>;

function DraftInput({
  busy,
  drafting,
  project,
  folders,
  onProject,
  onDraft,
}: {
  busy: boolean;
  drafting: boolean;
  project: SettingsFolder | undefined;
  folders: SettingsFolder[];
  onProject: (project: SettingsFolder) => void;
  onDraft: (text: string) => void;
}) {
  const [description, setDescription] = useState("");
  const disabled = busy || !description.trim();
  return (
    <View className="mx-2 min-h-[122px] justify-between gap-2 rounded-2xl border border-border-subtle bg-grouped-card px-3.5 pb-3 pt-3 shadow-sm">
      <TextInput
        accessibilityLabel="Describe what to automate and when"
        value={description}
        onChangeText={setDescription}
        editable={!busy}
        multiline
        textAlignVertical="top"
        placeholder="Summarize failed builds every morning…"
        placeholderTextColorClassName="accent-foreground-muted"
        className="min-h-12 max-h-40 font-sans text-base text-foreground"
      />
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Menu
          actions={folders.map((folder) => ({
            id: folder.key,
            title: folder.folderName,
            state: project?.key === folder.key ? "on" : "off",
          }))}
          onPressAction={({ nativeEvent }) => {
            const picked = folders.find((folder) => folder.key === nativeEvent.event);
            if (picked && !busy) onProject(picked);
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Choose automation project"
            disabled={busy || folders.length === 0}
            className="max-w-36 flex-row items-center gap-1.5 py-2"
            hitSlop={6}
          >
            <SymbolView name="folder" size={16} tintColorClassName="accent-icon" />
            <AppText numberOfLines={1} className="shrink text-sm text-foreground">
              {project?.folderName ?? "Chat"}
            </AppText>
            {folders.length > 0 && (
              <SymbolView name="chevron.down" size={12} tintColorClassName="accent-icon-muted" />
            )}
          </Pressable>
        </Menu>
        <Pressable
          accessibilityRole="button"
          disabled={disabled}
          hitSlop={6}
          className={`flex-row items-center gap-1.5 rounded-xl px-3 py-2 ${disabled ? "bg-subtle" : "bg-foreground"}`}
          onPress={() => onDraft(description.trim())}
        >
          <AppText
            className={`text-sm font-t3-medium ${disabled ? "text-foreground-muted" : "text-screen"}`}
          >
            Draft with agent
          </AppText>
          {drafting ? (
            <ActivityIndicator size="small" />
          ) : (
            <SymbolView
              name="arrow.up"
              size={15}
              tintColorClassName={disabled ? "accent-icon-muted" : "accent-screen"}
            />
          )}
        </Pressable>
      </View>
    </View>
  );
}

function creationScope(hostId: string) {
  return JSON.stringify([
    solus.account.syncAccount,
    solus.account.organizationId,
    solus.connections.existing(hostId)?.state.sessionGeneration,
  ]);
}

export function NewScheduledSettings() {
  const scope = useListened(solus.account.changes, () =>
    JSON.stringify([solus.account.syncAccount, solus.account.organizationId]),
  );
  return <NewAutomation key={scope} />;
}

function NewAutomation() {
  const { scopedHosts, selectedFolders, selectableFolders } = useSolusSettingsFilter();
  const folders = scopedHosts.flatMap((host) => {
    const onHost = selectableFolders.filter((folder) => folder.hostId === host.hostId);
    const chat = {
      key: host.hostId + ":chat",
      hostId: host.hostId,
      folderPath: NEW_CHAT_DIRECTORY,
      folderName: "Chat",
    };
    return [...onHost, chat].map((folder) =>
      scopedHosts.length > 1
        ? { ...folder, folderName: folder.folderName + " · " + host.hostName }
        : folder,
    );
  });
  const [project, setProject] = useState<SettingsFolder>();
  if (!project && folders[0]) {
    setProject(folders.find((folder) => folder.key === selectedFolders[0]?.key) ?? folders[0]);
  }
  const hostId = project?.hostId ?? "";
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [blank, setBlank] = useState(false);
  const [draftSession, setDraftSession] = useState<string>();
  const [pending, setPending] = useState<string>();
  const { run, busy } = useSettingsAction();
  const cwd = project?.folderPath ?? NEW_CHAT_DIRECTORY;
  const draft = useHostRead(solus.settingsReads.automations, hostId, null, !!draftSession);
  const openSession = useOpenThreadLink(hostId);
  const savedDraft =
    draftSession &&
    draft.data?.find(
      (task) => task.createdBy.kind === "agent" && task.createdBy.sessionId === draftSession,
    );

  function openAutomation(automationId: string) {
    navigation.dispatch(
      StackActions.replace("SettingsScheduledTaskEdit", { environmentId: hostId, automationId }),
    );
  }

  function create(choice: AutomationTemplate | { draft: string }) {
    void run(async () => {
      const connection = solus.connections.existing(hostId);
      if (connection?.state.readiness !== "ready") throw new Error("Reconnect to this host.");
      const scope = creationScope(hostId);
      const current = () =>
        navigation.isFocused() &&
        solus.connections.existing(hostId) === connection &&
        scope === creationScope(hostId);
      setPending("draft" in choice ? "draft" : choice.id);
      try {
        const machine = await connection.facts.when("machine");
        if (!current()) return;
        const agents = machine.agents.map((agent) => agentForProject(agent, cwd));
        if ("draft" in choice) {
          const provider = runnableAutomationAgent(agents, solus.personal.current().activeAgent);
          const model = newSessionModel(
            provider,
            solus.personal.runSettings(),
            agents.find((a) => a.id === provider),
          );
          const request = automationDraftSessionRequest(
            draftAutomationPrompt(choice.draft, cwd),
            cwd,
            provider,
            {
              modelId: model.preferredModel,
              contextWindow: model.contextWindow,
            },
          );
          const result = await connection.api.createHeadlessSession(request);
          if (current()) setDraftSession(result.sessionId);
        } else {
          const action = automationTemplateAction(choice, cwd, agents);
          const created = await connection.api.automationCreate(
            choice.name,
            action,
            false,
            choice.trigger,
            solus.personal.executionPreferences(),
          );
          if (current()) openAutomation(created.id);
        }
      } finally {
        setPending(undefined);
      }
    });
  }

  if (!project)
    return (
      <SettingsScreen title="New automation">
        <Note>Select a connected host.</Note>
      </SettingsScreen>
    );
  if (blank) return <TaskEditor environmentId={hostId} initialCwd={cwd} />;
  return (
    <SettingsScreen
      title="New automation"
      trailing={
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          hitSlop={8}
          onPress={() => setBlank(true)}
        >
          <AppText className="font-t3-medium text-foreground">Set up manually</AppText>
        </Pressable>
      }
    >
      <ScreenScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="px-2 pt-3"
        contentContainerStyle={{ paddingBottom: Math.max(24, insets.bottom) }}
      >
        {draftSession ? (
          <View className="mx-2 min-h-[122px] gap-4 rounded-2xl bg-grouped-card p-4">
            <AppText className="font-t3-medium text-foreground">
              {savedDraft ? savedDraft.name : "Drafting session started"}
            </AppText>
            <View className="flex-row flex-wrap gap-4">
              <Pressable
                accessibilityRole="button"
                onPress={() => openSession({ environmentId: hostId, threadId: draftSession })}
              >
                <AppText className="text-foreground">Open session</AppText>
              </Pressable>
              {savedDraft && (
                <Pressable accessibilityRole="button" onPress={() => openAutomation(savedDraft.id)}>
                  <AppText className="text-foreground">Open automation</AppText>
                </Pressable>
              )}
              <Pressable accessibilityRole="button" onPress={() => setDraftSession(undefined)}>
                <AppText className="text-foreground-muted">Dismiss</AppText>
              </Pressable>
            </View>
          </View>
        ) : (
          <DraftInput
            busy={busy}
            project={project}
            folders={folders}
            onProject={setProject}
            drafting={pending === "draft"}
            onDraft={(draft) => create({ draft })}
          />
        )}
        <View className="gap-1 px-2 pb-2 pt-6">
          <AppText className="font-t3-semibold text-lg text-foreground">
            Start from a template
          </AppText>
          <AppText className="text-sm text-foreground-muted">
            Templates create paused automations.
          </AppText>
        </View>
        {AUTOMATION_TEMPLATES.map((template) => (
          <Pressable
            key={template.id}
            accessibilityRole="button"
            disabled={busy}
            onPress={() => create(template)}
            className="min-h-[70px] flex-row items-center gap-3 rounded-xl px-2 py-2.5 active:bg-subtle"
          >
            <View className="w-[26px] items-center">
              <SymbolView name={icons[template.icon]} size={20} tintColorClassName="accent-icon" />
            </View>
            <View className="min-w-0 flex-1 gap-1">
              <View className="flex-row flex-wrap items-center justify-between gap-x-2">
                <AppText className="font-t3-medium text-base text-foreground">
                  {template.id === "release-notes" ? "Release notes" : template.name}
                </AppText>
                <AppText className="text-sm text-foreground-muted">{template.schedule}</AppText>
              </View>
              <AppText className="text-sm text-foreground-muted">
                {template.shortDescription}
              </AppText>
            </View>
            {pending === template.id ? (
              <ActivityIndicator size="small" />
            ) : (
              <SymbolView name="chevron.right" size={15} tintColorClassName="accent-icon-muted" />
            )}
          </Pressable>
        ))}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
