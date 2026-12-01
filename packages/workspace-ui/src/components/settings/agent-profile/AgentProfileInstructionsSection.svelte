<script lang="ts">
  /**
   * Settings → Agent profile → Instructions: the person's own instructions, a
   * personal setting every prompt carries (plans/018 §3.1), so they follow the
   * person to every host like the rest of the profile. The extra instructions
   * go with every run; the per-model instructions only when that model runs.
   * The home's CLAUDE.md and AGENTS.md are not here: they belong with a project.
   */
  import EditorField from "../../code-editor/EditorField.svelte";
  import SessionChip from "../../pickers/SessionChip.svelte";
  import type { PickerSelection } from "../../pickers/lib/picker-selection";
  import { getAgentContext, getSettingsContext } from "../../../contexts";
  import { requestInputFocus } from "../../../lib/inputFocus";
  import SettingsSection from "../SettingsSection.svelte";
  import SettingsRow from "../SettingsRow.svelte";
  import { managedSetting } from "../policy/managed-setting.svelte";
  import { modelInstructionGroups } from "./lib/agent-profile-entries";

  const theme = getSettingsContext();
  const agentContext = getAgentContext();

  const groups = $derived(modelInstructionGroups(agentContext.agents, agentContext.metadata));
  const modelRows = $derived(groups.flatMap((group) => group.models));

  // The model whose instructions show. The shared model picker edits it in place.
  const modelSelection = $state<PickerSelection>({
    provider: theme.activeAgent,
    modelId: agentContext.metadata[theme.activeAgent]?.defaultModel ?? null,
    reasoningEffort: "high",
    fastMode: false,
  });
  const selectedModelId = $derived(
    modelRows.some((m) => m.id === modelSelection.modelId) ? (modelSelection.modelId ?? "") : (modelRows[0]?.id ?? ""),
  );
  const selectedModelLabel = $derived(modelRows.find((m) => m.id === selectedModelId)?.label ?? selectedModelId);
  const modelsWithInstructions = $derived(
    new Set(Object.entries(theme.modelInstructions).filter(([, text]) => text.trim()).map(([modelId]) => modelId)),
  );
</script>

<SettingsSection label="Instructions" description="Your own instructions, sent with every prompt on every host. A project's CLAUDE.md or AGENTS.md stays with the project.">
  <SettingsRow label="Extra instructions" managed={managedSetting("extraInstructions")} description="Appended to the system prompt for every agent run." testId="agent-profile-extra-instructions">
    {#snippet body()}
      <EditorField language="markdown"
        label="Extra instructions"
        value={theme.extraInstructions}
        onChange={(md) => theme.setPersonal("extraInstructions", md)}
        onBlur={() => requestInputFocus()}
        placeholder="Prefer concise answers. Use specific libraries. Follow my writing style."
      />
    {/snippet}
  </SettingsRow>
  <SettingsRow label="Per-model instructions" managed={managedSetting("modelInstructions")} description="Added after the instructions above when this model runs." testId="agent-profile-model-instructions">
    {#snippet control()}
      <SessionChip
        browseAgents
        modelOnly
        selection={modelSelection}
        menuSide="bottom"
        ariaLabel="Model"
        returnFocusOnClose
        disabled={modelRows.length === 0}
        markedModels={{ modelIds: modelsWithInstructions, label: "Has instructions" }}
        class="w-full @min-[30rem]/pane:w-56"
      />
    {/snippet}
    {#snippet body()}
      <EditorField language="markdown"
        label={selectedModelLabel ? `${selectedModelLabel} instructions` : "Per-model instructions"}
        value={theme.modelInstructions[selectedModelId] ?? ""}
        onChange={(md) => theme.setPersonal("modelInstructions", { ...$state.snapshot(theme.modelInstructions), [selectedModelId]: md })}
        onBlur={() => requestInputFocus()}
        placeholder="Instructions that only apply when {selectedModelLabel || 'this model'} is running."
      />
    {/snippet}
  </SettingsRow>
</SettingsSection>
