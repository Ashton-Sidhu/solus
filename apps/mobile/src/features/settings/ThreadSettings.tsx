import { agentProjectInstance, needsOnlyConnection } from "@solus/contracts/provider-instance-models";
import { managedModeDenial } from "@solus/contracts/managed-permission-modes";
import { seatProviderSchema } from "@solus/contracts/seats";
import { AGENT_LABELS, type AgentId } from "@solus/contracts/types";
import { isTaskFolderPath } from "@solus/contracts/projects";
import { useSyncExternalStore } from "react";
import {
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { Alert } from "react-native";
import {
  permissionModesFor,
  selectModel,
} from "@solus-mobile/features/conversation/lib/run-settings";
import {
  modelChoiceGroup,
  type ModelChoice,
} from "@solus-mobile/features/conversation/lib/model-catalog";
import { isModelPickerAgentVisible } from "@solus/client-core/model-picker-agents";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  activeComposerDraftKey,
  isQueuedEditDraftKey,
  selectQueuedRunModel,
  useQueuedRunEdit,
} from "../threads/queued-edit";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import {
  ThreadSettingsPickerScreen,
  type ExistingThreadSettingsRouteParams,
} from "../threads/ThreadSettingsSheet";
import { runOptionsFor, type PickerRunOptions } from "../threads/thread-settings-sheet-state";
import { EmptyState } from "../../components/ui/EmptyState";
import { solus } from "../../runtime";
import { useModelPickerHost } from "./use-model-picker-host";

export function SolusThreadSettings({
  route,
}: StaticScreenProps<ExistingThreadSettingsRouteParams>) {
  const store =
    route.params &&
    solus.openConversation(route.params.environmentId, route.params.threadId);
  const navigation = useNavigation();
  if (!store)
    return (
      <EmptyState
        title="Session unavailable"
        detail="Open the session to change its settings."
        actionLabel="Back"
        onAction={() => navigation.goBack()}
      />
    );
  return <Picker store={store} params={route.params} />;
}

function Picker({
  store,
  params,
}: {
  store: ConversationStore;
  params: ExistingThreadSettingsRouteParams;
}) {
  const navigation = useNavigation();
  const meta = useSyncExternalStore(store.meta.subscribe, store.metaSnapshotOf);
  const threadKey = scopedThreadKey(params.environmentId, params.threadId);
  const edit = useQueuedRunEdit(threadKey);
  const editingQueue = isQueuedEditDraftKey(params.draftKey);
  const activeEdit = editingQueue && activeComposerDraftKey(threadKey, params.draftKey, edit) === params.draftKey
    ? edit : null;
  const queuedModel = activeEdit?.hostModelSelection ?? activeEdit?.hostInitialModel;
  const provider = queuedModel?.provider ?? meta.run.provider;
  const modelId = queuedModel ? queuedModel.modelConfig.modelId : meta.run.model;
  const runOptions = queuedModel?.modelConfig ?? meta.run;
  const { controller } = store;
  const cwd = isTaskFolderPath(meta.run.workingDirectory)
    ? meta.run.projectRoot
    : meta.run.workingDirectory;
  const host = useModelPickerHost(params.environmentId, cwd);
  const agents = (host.agents ?? meta.runOptions.agents ?? []).filter(
    (agent) =>
      isModelPickerAgentVisible(agent.id, __DEV__) && !controller.policy.providerDenial(agent.id) &&
      (agent.available !== false || needsOnlyConnection(agent) || agent.id === provider),
  );
  const connectAction = (agentId: string) => {
    const seat = seatProviderSchema.safeParse(agentId);
    if (!seat.success || !controller.mayDrive) return undefined;
    return {
      label: seat.data === "codex" ? "Sign in with ChatGPT" : `Connect ${AGENT_LABELS[seat.data]}`,
      onPress: () => {
        navigation.goBack();
        void controller.auth.run({ kind: "login", provider: seat.data }, meta.run.workingDirectory);
      },
    };
  };
  const defaults = solus.personal.runSettings();
  const groups = agents.map((agent) => {
    const group = modelChoiceGroup(agent, defaults, agentProjectInstance(agent, cwd));
    const connects = needsOnlyConnection(agent);
    return {
      ...group,
      statusNotice: agent.unavailableReason ?? host.providerNotice(agent.id),
      noticeAction: connects ? connectAction(agent.id) : undefined,
      models:
        agent.available === false && !connects
          ? []
          : group.models.filter((model) => !controller.policy.modelDenial(agent.id, model.model)),
    };
  });
  const selectedChoice = groups
    .flatMap((group) => group.models)
    .find((choice) => choice.provider === provider && (modelId ? modelId === choice.model : choice.isDefault));
  const pickQueuedModel = (choice: ModelChoice, options: Partial<PickerRunOptions>) => {
    if (!activeEdit || !controller.mayDrive) return;
    const agent = agents.find((candidate) => candidate.id === choice.provider);
    if (!agent || controller.policy.modelDenial(agent.id, choice.model)) return;
    const sameModel = provider === agent.id && selectedChoice?.model === choice.model;
    const defaultsForModel = selectModel(agent.id, choice.model, defaults, agent);
    const current = sameModel ? runOptions : defaultsForModel;
    selectQueuedRunModel(threadKey, params.draftKey, {
      provider: agent.id,
      modelConfig: {
        modelId: choice.model,
        reasoningEffort: current.reasoningEffort,
        contextWindow: sameModel && queuedModel ? queuedModel.modelConfig.contextWindow : defaultsForModel.contextWindow,
        fastMode: current.fastMode,
        ...runOptionsFor(choice, options),
      },
    });
  };
  const permissionChoices = (agentId: AgentId) => {
    const agent = agents.find((entry) => entry.id === agentId);
    return permissionModesFor(agent?.capabilities).map((mode) => ({
      mode,
      disabledReason: editingQueue
        ? "Permission mode belongs to the session."
        : !controller.mayDrive
          ? "You cannot change this session."
          : agent?.capabilities?.permissions === false
            ? "This provider controls its own permissions."
            : controller.policy.modeDenial(mode)?.message ?? managedModeDenial(agentId, agent?.capabilities, mode) ?? undefined,
    }));
  };

  return (
    <ThreadSettingsPickerScreen
      hostId={params.environmentId}
      catalog={host}
      groups={groups}
      selected={{
        provider,
        model: modelId,
        reasoningEffort: runOptions.reasoningEffort,
        fastMode: runOptions.fastMode,
      }}
      permissionMode={meta.run.permissionMode}
      permissionChoices={permissionChoices}
      claudeAutoModeTarget={!editingQueue && controller.mayDrive
        ? { cwd: meta.run.workingDirectory || undefined, sessionId: params.threadId }
        : undefined}
      onUpdatePermissionMode={(mode) => {
        if (editingQueue) return false;
        if (controller.mayDrive && controller.updateRun({ permissionMode: mode })) return true;
        Alert.alert("Could not change permission mode", controller.policy.modeDenial(mode)?.message);
        return false;
      }}
      onUpdateOptions={(options) => {
        if (!selectedChoice || !controller.mayDrive) return;
        if (editingQueue) pickQueuedModel(selectedChoice, options);
        else controller.updateRun(runOptionsFor(selectedChoice, options));
      }}
      onSelectModel={(choice, options) => {
        if (editingQueue) {
          pickQueuedModel(choice, options);
          return;
        }
        const agent = agents.find((candidate) => candidate.id === choice.provider);
        if (controller.mayDrive && agent && agent.id !== "opencode") {
          controller.pickProvider(agent.id);
          controller.updateRun({ model: choice.model, ...runOptionsFor(choice, options) });
        }
      }}
      onClose={() => navigation.goBack()}
    />
  );
}
