<script lang="ts">
  import { Trash2 as DeleteIcon } from "@lucide/svelte";
  import { MAX_INSTRUCTIONS } from "@solus/contracts/settings";
  import { getAgentContext } from "../../../contexts";
  import { formatComboText } from "../../../lib/keybindings/match";
  import EditorField from "../../code-editor/EditorField.svelte";
  import SessionChip from "../../pickers/SessionChip.svelte";
  import { Button } from "../../ui/button";
  import { Input } from "../../ui/input";
  import { pickerFromWorkerModel, workerModelAgents, workerModelFor } from "../lib/worker-models";
  import { isSamePrompt, type PromptDraft } from "./lib/prompt-entries";
  import { unsavedPrompts } from "./lib/unsaved-prompts.svelte";

  interface Props {
    formKey: string;
    title: string;
    saved: PromptDraft;
    isNew?: boolean;
    hasName?: boolean;
    templates?: readonly PromptDraft[];
    namePlaceholder?: string;
    promptLabel?: string;
    promptPlaceholder: string;
    deleteLabel?: string;
    onSave: (draft: PromptDraft) => string | null;
    onClose: () => void;
    onDelete?: () => void;
  }
  let {
    formKey,
    title,
    saved,
    isNew = false,
    hasName = true,
    templates = [],
    namePlaceholder = "",
    promptLabel = "Prompt",
    promptPlaceholder,
    deleteLabel,
    onSave,
    onClose,
    onDelete,
  }: Props = $props();

  const uid = $props.id();
  const saveKey = formatComboText({ mod: true, code: "Enter" });
  const agentContext = getAgentContext();
  const agents = $derived(workerModelAgents(agentContext.metadata));

  const unsaved = $derived(unsavedPrompts.draftOf(formKey));
  const draft = $derived(unsaved ?? saved);
  const picker = $derived(draft.runsOn ? pickerFromWorkerModel(draft.runsOn) : null);
  const canSave = $derived(
    !!unsaved && (!hasName || !!draft.name.trim()) && !!draft.prompt.trim() && draft.prompt.length <= MAX_INSTRUCTIONS,
  );
  let problem = $state<string | null>(null);

  function change(patch: Partial<PromptDraft>) {
    problem = null;
    const next = { ...draft, ...patch };
    if (isSamePrompt(next, saved)) unsavedPrompts.drop(formKey);
    else unsavedPrompts.keep(formKey, title, next);
  }

  function save() {
    if (!canSave) return;
    problem = onSave({ ...draft, name: draft.name.trim() });
    if (problem) return;
    unsavedPrompts.drop(formKey);
    onClose();
  }

  function cancel() {
    unsavedPrompts.drop(formKey);
    onClose();
  }

  function submitKey(event: KeyboardEvent) {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    event.stopPropagation();
    save();
  }

  function cancelKey(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div role="group" aria-label={title} class="flex min-w-0 flex-col gap-3.5 px-4 py-3.5" data-testid="prompt-form" onkeydowncapture={submitKey} onkeydown={cancelKey}>
  {#if isNew || !hasName}
    <div class="flex min-h-7 flex-wrap items-center gap-1.5">
      <span class="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{title}</span>
      {#if templates.length > 0}
        <span class="pr-1 text-[13px] text-muted-foreground">Start from</span>
        {#each templates as template (template.name)}
          <Button
            variant="outline"
            size="sm"
            class="pointer-coarse:min-h-11"
            title={template.prompt}
            onclick={() => change({ name: template.name, prompt: template.prompt, ...(template.runsOn ? { runsOn: template.runsOn } : {}) })}
          >
            {template.name}
          </Button>
        {/each}
      {/if}
    </div>
  {/if}

  {#if hasName}
    <div class="flex flex-col gap-3.5 @min-[34rem]/prompts:flex-row @min-[34rem]/prompts:gap-3">
      <div class="flex min-w-0 flex-1 flex-col gap-1.5">
        <label for="{uid}-name" class="text-[13px] font-medium text-foreground">Name</label>
        <Input
          id="{uid}-name"
          value={draft.name}
          placeholder={namePlaceholder}
          autofocus={isNew}
          maxlength={200}
          class="text-workspace-chrome pointer-coarse:min-h-11"
          oninput={(event) => change({ name: event.currentTarget.value })}
        />
      </div>
      {#if picker}
        <div class="flex min-w-0 flex-col gap-1.5 @min-[34rem]/prompts:w-55">
          <span class="text-[13px] font-medium text-foreground">Model</span>
          <SessionChip
            browseAgents
            selection={picker}
            {agents}
            allowFastMode={false}
            menuSide="bottom"
            ariaLabel="Model and reasoning"
            class="h-8 w-full border border-input bg-(--solus-form-input-bg) pointer-coarse:min-h-11"
            onSelectionChange={(selection) => {
              const runsOn = workerModelFor(selection.provider, selection.modelId, selection.reasoningEffort);
              if (runsOn) change({ runsOn });
            }}
          />
        </div>
      {/if}
    </div>
  {/if}

  <EditorField
    label={promptLabel}
    language="markdown"
    value={draft.prompt}
    onChange={(prompt) => change({ prompt })}
    maxLength={MAX_INSTRUCTIONS}
    placeholder={promptPlaceholder}
    showsLabel
    autofocus={!isNew || !hasName}
    actions={formActions}
  />

  {#if problem}<p role="alert" class="text-[13px] text-destructive">{problem}</p>{/if}

  <div class="flex flex-wrap items-center justify-end gap-2">
    {#if onDelete && deleteLabel}
      <Button variant="ghost" size="sm" class="-ml-2.5 text-muted-foreground hover:text-destructive pointer-coarse:min-h-11" onclick={onDelete}>
        <DeleteIcon aria-hidden="true" />
        {deleteLabel}
      </Button>
    {/if}
    <span class="flex-1" aria-hidden="true"></span>
    {@render formActions()}
  </div>
</div>

{#snippet formActions()}
  <Button variant="ghost" size="sm" class="text-muted-foreground pointer-coarse:min-h-11" onclick={cancel}>Cancel</Button>
  <Button size="sm" class="gap-1.5 pointer-coarse:min-h-11" disabled={!canSave} onclick={save}>
    Save
    <span class="font-normal opacity-75 pointer-coarse:hidden" aria-hidden="true">{saveKey}</span>
  </Button>
{/snippet}
