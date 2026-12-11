<script lang="ts">
  import { tick } from "svelte";
  import { ChevronDown as CaretDownIcon, Plus as AddIcon } from "@lucide/svelte";
  import { getAgentContext, getSettingsContext } from "../../../contexts";
  import { toasts } from "../../../lib/toasts";
  import { providerMark } from "../../insights/lib/provider";
  import { Button } from "../../ui/button";
  import * as DropdownMenu from "../../ui/dropdown-menu";
  import ProviderMark from "../../ui/ProviderMark.svelte";
  import { saveModelInstructions } from "../lib/model-instructions.svelte";
  import { savedOrProblem, SETTING_NOT_SAVED } from "../lib/unsaved-settings";
  import { managedSetting } from "../policy/managed-setting.svelte";
  import PromptForm from "../prompt-list/PromptForm.svelte";
  import PromptRow from "../prompt-list/PromptRow.svelte";
  import { unsavedPrompts } from "../prompt-list/lib/unsaved-prompts.svelte";
  import SettingsRow from "../SettingsRow.svelte";
  import { modelInstructionGroups, modelsWithInstructions } from "./lib/agent-profile-entries";

  const settings = getSettingsContext();
  const agentContext = getAgentContext();
  const formKeyOf = (modelId: string) => `settings/model-instructions/${modelId}`;

  const groups = $derived(modelInstructionGroups(agentContext.agents, agentContext.metadata));
  let openId = $state<string | null>(null);
  const rows = $derived(
    modelsWithInstructions(groups, settings.modelInstructions, (modelId) => modelId === openId || !!unsavedPrompts.draftOf(formKeyOf(modelId))),
  );
  const freeGroups = $derived(
    groups
      .map((group) => ({ ...group, models: group.models.filter((model) => !rows.some((row) => row.id === model.id)) }))
      .filter((group) => group.models.length > 0),
  );
  let listEl = $state<HTMLElement | null>(null);
  let addButton = $state<HTMLElement | null>(null);

  async function closeForm(modelId: string) {
    openId = null;
    await tick();
    (listEl?.querySelector<HTMLElement>(`[data-prompt-edit="${CSS.escape(modelId)}"]`) ?? addButton)?.focus();
  }

  function remove(modelId: string, label: string) {
    const text = settings.modelInstructions[modelId] ?? "";
    if (!saveModelInstructions(settings, modelId, "")) {
      toasts.error(SETTING_NOT_SAVED);
      return;
    }
    unsavedPrompts.drop(formKeyOf(modelId));
    void closeForm(modelId);
    toasts.success(`Deleted the instructions for ${label}`, {
      action: { label: "Undo", onAction: () => { saveModelInstructions(settings, modelId, text); } },
    });
  }
</script>

<SettingsRow
  label="Per-model instructions"
  managed={managedSetting("modelInstructions")}
  description="Added after the instructions above when this model runs."
  bodyVisible={rows.length > 0}
  testId="agent-profile-model-instructions"
>
  {#snippet control()}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger disabled={freeGroups.length === 0}>
        {#snippet child({ props })}
          <Button {...props} bind:ref={addButton} variant="outline" size="sm" class="pointer-coarse:min-h-11">
            <AddIcon aria-hidden="true" />
            Add model
            <CaretDownIcon class="opacity-60" aria-hidden="true" />
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        side="bottom"
        align="end"
        class="max-h-80 w-60"
        onCloseAutoFocus={(event) => { if (openId) event.preventDefault(); }}
      >
        {#each freeGroups as group (group.provider)}
          <DropdownMenu.Group>
            <DropdownMenu.GroupHeading>{group.agentLabel}</DropdownMenu.GroupHeading>
            {#each group.models as model (model.id)}
              <DropdownMenu.Item onSelect={() => (openId = model.id)}><span class="truncate">{model.label}</span></DropdownMenu.Item>
            {/each}
          </DropdownMenu.Group>
        {/each}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/snippet}
  {#snippet body()}
    <div bind:this={listEl} class="@container/prompts min-w-0 divide-y divide-(--hairline) overflow-hidden rounded-lg border border-input">
      {#each rows as row (row.id)}
        {#if openId === row.id}
          <PromptForm
            formKey={formKeyOf(row.id)}
            title={row.label}
            saved={{ name: row.label, prompt: settings.modelInstructions[row.id] ?? "" }}
            hasName={false}
            promptLabel="Instructions"
            promptPlaceholder="Instructions that only apply when {row.label} is running."
            deleteLabel="Delete instructions"
            onSave={({ prompt }) => savedOrProblem(saveModelInstructions(settings, row.id, prompt))}
            onClose={() => void closeForm(row.id)}
            onDelete={row.hasInstructions ? () => remove(row.id, row.label) : undefined}
          />
        {:else}
          <PromptRow
            id={row.id}
            name={row.label}
            prompt={settings.modelInstructions[row.id] ?? ""}
            isUnsaved={!!unsavedPrompts.draftOf(formKeyOf(row.id))}
            onEdit={() => (openId = row.id)}
          >
            {#snippet icon()}
              {#if row.provider}<ProviderMark mark={providerMark(row.provider)} size={16} transparent />{/if}
            {/snippet}
            {#snippet menu()}
              <DropdownMenu.Item variant="destructive" onSelect={() => remove(row.id, row.label)}>Delete</DropdownMenu.Item>
            {/snippet}
          </PromptRow>
        {/if}
      {/each}
    </div>
  {/snippet}
</SettingsRow>
