import { automationAgents } from "@solus/client-core/model-picker-agents";
import { managedModeDenial } from "@solus/contracts/managed-permission-modes";
import { agentProjectInstance } from "@solus/contracts/provider-instance-models";
import {
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { useCallback, useSyncExternalStore } from "react";
import {
  AutomationModelDrafts,
  type AutomationModelChoice,
  type AutomationModelDraft,
} from "@solus-mobile/features/settings/automation-model-drafts";
import { workPolicy } from "@solus-mobile/features/policy/lib/policy-view";
import {
  newSessionModel,
  permissionModesFor,
  selectModel,
} from "@solus-mobile/features/conversation/lib/run-settings";
import { modelChoiceGroup } from "@solus-mobile/features/conversation/lib/model-catalog";
import { ThreadSettingsPickerScreen } from "../../threads/ThreadSettingsSheet";
import { runOptionsFor } from "../../threads/thread-settings-sheet-state";
import { Note } from "../SettingsFeedback";
import { solus } from "../../../runtime";
import { useModelPickerHost } from "../use-model-picker-host";

export const automationModelDrafts = new AutomationModelDrafts();

export function AutomationModelPicker({
  route,
}: StaticScreenProps<{ editorKey: string }>) {
  const { editorKey } = route.params;
  const subscribe = useCallback(
    (listener: () => void) => automationModelDrafts.subscribe(editorKey, listener),
    [editorKey],
  );
  const draft = useSyncExternalStore(subscribe, () => automationModelDrafts.read(editorKey));
  if (!draft) return <Note>Open a scheduled task to choose a model.</Note>;
  return (
    <Picker
      draft={draft}
      onUpdate={(patch) => automationModelDrafts.change(editorKey, patch)}
    />
  );
}

function Picker({
  draft,
  onUpdate,
}: {
  draft: AutomationModelDraft;
  onUpdate: (patch: Partial<AutomationModelChoice>) => void;
}) {
  const navigation = useNavigation();
  const host = useModelPickerHost(draft.hostId, draft.cwd);
  const policy = workPolicy(host.policies, draft.organizationId);
  const defaults = solus.personal.runSettings();
  const agents = automationAgents(host.agents ?? []).filter(
    (agent) => !policy.providerDenial(agent.id),
  );
  const groups = agents.map((agent) => {
    const group = modelChoiceGroup(
      {
        ...agent,
        models: [{ id: "", label: "Provider default" }, ...agent.models],
        defaultModel: "",
      },
      defaults,
      agentProjectInstance(agent, draft.cwd),
    );
    return {
      ...group,
      statusNotice: agent.unavailableReason ?? host.providerNotice(agent.id),
      models:
        agent.available === false
          ? []
          : group.models.filter(
              (model) => !model.model || !policy.modelDenial(agent.id, model.model),
            ),
    };
  });
  const selected = groups
    .find((group) => group.provider === draft.provider)
    ?.models.find((model) => model.model === draft.model);
  return (
    <ThreadSettingsPickerScreen
      hostId={draft.hostId}
      catalog={host}
      groups={groups}
      selected={{
        provider: draft.provider,
        model: draft.model,
        reasoningEffort: draft.reasoningEffort,
        fastMode: draft.fastMode,
      }}
      permissionMode={draft.permissions}
      permissionChoices={(agentId) => {
        const agent = agents.find((entry) => entry.id === agentId);
        return permissionModesFor(agent?.capabilities).map((mode) => ({
          mode,
          disabledReason: agent?.capabilities?.permissions === false
            ? "This provider controls its own permissions."
            : policy.modeDenial(mode)?.message ?? managedModeDenial(agentId, agent?.capabilities, mode) ?? undefined,
        }));
      }}
      onUpdatePermissionMode={(mode) => {
        onUpdate({ permissions: mode });
        return true;
      }}
      onUpdateOptions={(options) => {
        if (selected) onUpdate(runOptionsFor(selected, options));
      }}
      onSelectModel={(choice, options) => {
        const agent = agents.find((entry) => entry.id === choice.provider);
        if (!agent) return;
        const model = choice.model;
        const run = model
          ? selectModel(agent.id, model, defaults, agent)
          : newSessionModel(agent.id, defaults, agent);
        onUpdate({
          provider: agent.id,
          model,
          reasoningEffort: run.reasoningEffort,
          fastMode: !!model && run.fastMode,
          ...runOptionsFor(choice, options),
        });
      }}
      onClose={() => navigation.goBack()}
    />
  );
}
