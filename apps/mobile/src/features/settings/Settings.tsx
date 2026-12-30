import { useHostDisplay } from "../../lib/use-host-display";
import { useState, useSyncExternalStore } from "react";
import { TextInput, View } from "react-native";
import { settingsDefinitions } from "@solus/client-core/settings-definitions";
import { AppText as Text } from "../../components/ui/AppText";
import { useNavigation } from "@react-navigation/native";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import {
  PERMISSION_MODE_TEXT,
  PERMISSION_MODES,
  effortLabel,
  modelLabel,
  newSessionModel,
} from "@solus-mobile/features/conversation/lib/run-settings";
import {
  isWorkerModelChoiceSelected,
  workerModelAfterChoice,
  workerModelChoices,
} from "@solus-mobile/features/settings/worker-model-choices";
import type { PersonalSettings } from "@solus/contracts/settings";
import { hostReadinessCopy } from "@solus/client-core/host-readiness";
import { RATE_LIMIT_CHOICES } from "./settings-labels";
import { PROVIDERS, sessionModelPatch } from "@solus/contracts/provider-model-settings";
import type { PageApply } from "./apply/ApplySettings";
import { InstructionSettings, SettingsPage } from "./SettingsPages";
import { solus } from "../../runtime";
import { hostRows } from "../layout/workspace/host-stores";
import { useListened } from "@solus-mobile/app/app-context";

export function SolusHosts() {
  const navigation = useNavigation();
  const display = useHostDisplay();
  const [showHidden, setShowHidden] = useState(false);
  const rows = useListened(hostRows.changes, hostRows.rows);
  return (
    <SettingsScreen title="Environments">
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-6 px-5 py-4"
      >
        <SettingsSection title="Local environments">
          {rows.some((row) => display.hidden.includes(row.hostId)) && (
            <SettingsSwitchRow label="Show hidden environments" icon="eye" value={showHidden} onValueChange={setShowHidden} />
          )}
          {display.rows(rows, (row) => row.hostId, showHidden).map((row) => (
            <SettingsRow
              key={row.hostId}
              icon="desktopcomputer"
              label={row.label}
              value={[display.hidden.includes(row.hostId) && "Hidden", display.pinned.includes(row.hostId) && "Pinned", row.address, hostReadinessCopy(solus.connections.readiness(row.hostId), row.label).label]
                .filter(Boolean).join(" · ")}
              onPress={() =>
                navigation.navigate("SettingsEnvironmentDetail", {
                  environmentId: row.hostId,
                })
              }
            />
          ))}
          <SettingsRow
            icon="plus"
            label="Add environment"
            onPress={() => navigation.navigate("SettingsEnvironmentNew")}
          />
        </SettingsSection>
      </ScreenScrollView>
    </SettingsScreen>
  );
}

const SESSION_APPLY: PageApply = {
  listing: [
    "personal.defaultModel",
    "personal.defaultPermissionMode",
    "personal.rateLimitBehavior",
    "personal.workerModel",
    "personal.fallbackModel",
    "personal.delegationInstructions",
    "personal.reviewGuideInstructions",
    "personal.generatePrGuidesOnOpen",
    "personal.autoRenameSessions",
    "personal.sidebarCompletedRetentionDays",
  ],
};

export function SolusSessionSettings() {
  const settings = useSyncExternalStore(solus.personal.changes.subscribe, solus.personal.current);
  const navigation = useNavigation();
  const provider = settings.activeAgent;
  const savedModel = settings.defaultModels[provider];
  const run = newSessionModel(provider, settings);
  const definition = settingsDefinitions["sessions.default-model"];
  return (
    <SettingsPage title="Sessions" apply={SESSION_APPLY}>
      <SettingsSection title="New sessions" footer={definition.description}>
        <SettingsRow
          icon="bolt.circle"
          label={definition.label}
          value={[PROVIDERS.find((agent) => agent.id === provider)?.label, modelLabel(provider, run.preferredModel), effortLabel(run.reasoningEffort)].join(" · ")}
          valuePosition="below"
          onPress={() => navigation.navigate("SettingsDefaultModel")}
        />
        {savedModel ? (
          <SettingsRow
            icon="arrow.clockwise"
            label="Use built-in default model"
            onPress={() => solus.personal.set(sessionModelPatch(settings, { provider, modelId: null, ...run }))}
          />
        ) : null}
      </SettingsSection>
      <SettingsSection title="Default permissions">
        {PERMISSION_MODES.map((mode) => (
          <SettingsRow
            key={mode}
            icon={settings.defaultPermissionMode === mode ? "checkmark" : "circle"}
            label={PERMISSION_MODE_TEXT[mode].label}
            onPress={() => solus.personal.set({ defaultPermissionMode: mode })}
          />
        ))}
      </SettingsSection>
      <SettingsSection title="Rate limit behavior">
        {RATE_LIMIT_CHOICES.map(({ mode, label }) => (
          <SettingsRow
            key={mode}
            icon={settings.rateLimitBehavior === mode ? "checkmark" : "circle"}
            label={label}
            onPress={() => solus.personal.set({ rateLimitBehavior: mode })}
          />
        ))}
      </SettingsSection>
      <WorkerModelSetting
        setting="workerModel"
        title="Default worker model"
        offLabel="Caller's model"
        footer="For child sessions started without a provider or model."
        current={settings.workerModel}
      />
      <WorkerModelSetting
        setting="fallbackModel"
        title="Fallback model"
        offLabel="No fallback"
        footer="Replaces the default for agent-started sessions when its provider is out of usage."
        current={settings.fallbackModel}
      />
      <InstructionSettings />
      <SettingsSection>
        <SettingsSwitchRow
          icon="pencil"
          label="Name new sessions"
          value={settings.autoRenameSessions}
          onValueChange={(autoRenameSessions) => solus.personal.set({ autoRenameSessions })}
        />
      </SettingsSection>
      <CompletedRetentionSetting days={settings.sidebarCompletedRetentionDays} />
    </SettingsPage>
  );
}

function CompletedRetentionSetting(props: { readonly days: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const days = Number(draft);
    if (draft !== null && draft.trim() !== "" && Number.isFinite(days)) {
      solus.personal.set({ sidebarCompletedRetentionDays: Math.max(1, Math.min(365, Math.floor(days))) });
    }
    setDraft(null);
  };
  const definition = settingsDefinitions["sessions.completed-retention"];
  return (
    <SettingsSection title={definition.label} footer={definition.description}>
      <View className="gap-2 px-4 py-3">
        <Text className="text-sm text-foreground-muted">Days for completed sessions</Text>
        <TextInput
          accessibilityLabel="Days for completed sessions"
          value={draft ?? String(props.days)}
          onChangeText={setDraft}
          onEndEditing={commit}
          keyboardType="number-pad"
          returnKeyType="done"
          maxLength={3}
          textAlignVertical="center"
          className="min-h-8 font-sans text-base text-foreground"
        />
      </View>
    </SettingsSection>
  );
}

function WorkerModelSetting(props: {
  setting: "workerModel" | "fallbackModel";
  title: string;
  offLabel: string;
  footer: string;
  current: PersonalSettings["workerModel"];
}) {
  return (
    <SettingsSection title={props.title} footer={props.footer}>
      {workerModelChoices(props.current, props.offLabel).map((choice) => (
        <SettingsRow
          key={choice.key}
          icon={isWorkerModelChoiceSelected(choice, props.current) ? "checkmark" : "circle"}
          label={choice.label}
          onPress={() =>
            solus.personal.set({ [props.setting]: workerModelAfterChoice(choice, props.current) })
          }
        />
      ))}
    </SettingsSection>
  );
}
