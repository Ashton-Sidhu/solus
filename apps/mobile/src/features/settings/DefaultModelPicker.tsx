import { useNavigation } from "@react-navigation/native";
import { agentProjectInstance } from "@solus/contracts/provider-instance-models";
import { defaultModelAgents, sessionModelPatch } from "@solus/contracts/provider-model-settings";
import { useListened } from "@solus-mobile/app/app-context";
import { modelChoiceGroup, type ModelChoice } from "@solus-mobile/features/conversation/lib/model-catalog";
import { newSessionModel } from "@solus-mobile/features/conversation/lib/run-settings";
import { solus } from "../../runtime";
import { ThreadSettingsPickerScreen } from "../threads/ThreadSettingsSheet";
import type { PickerRunOptions } from "../threads/thread-settings-sheet-state";
import { useModelPickerHost } from "./use-model-picker-host";

export function DefaultModelPicker() {
  const navigation = useNavigation();
  const settings = useListened(solus.personal.changes, solus.personal.current);
  const hostId = useListened(solus.personal.changes, solus.personal.homeHostId) ?? "";
  const host = useModelPickerHost(hostId, "");
  const agents = defaultModelAgents(host.agents ?? []);
  const groups = agents.map((agent) => modelChoiceGroup(agent, settings, agentProjectInstance(agent)));
  const provider = settings.activeAgent;
  const run = newSessionModel(provider, settings, agents.find((agent) => agent.id === provider));
  const current = groups.find((group) => group.provider === provider)
    ?.models.find((choice) => choice.model === run.preferredModel);

  function save(choice: ModelChoice, options: PickerRunOptions) {
    const profile = agents.find((agent) => agent.id === choice.provider)?.modelProfiles?.[choice.model];
    solus.personal.set(sessionModelPatch(solus.personal.current(), {
      provider: choice.provider,
      modelId: choice.model,
      ...options,
    }, profile));
  }

  return (
    <ThreadSettingsPickerScreen
      hostId={hostId}
      catalog={host}
      groups={groups}
      selected={{ provider, model: run.preferredModel, ...run }}
      permissionMode={settings.defaultPermissionMode}
      permissionChoices={() => []}
      onUpdatePermissionMode={() => false}
      onSelectModel={save}
      onUpdateOptions={(options) => {
        if (current) save(current, { ...run, ...options });
      }}
      onClose={() => navigation.goBack()}
    />
  );
}
