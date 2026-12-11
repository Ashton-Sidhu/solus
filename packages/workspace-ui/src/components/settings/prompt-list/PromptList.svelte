<script lang="ts">
  import { tick, untrack } from "svelte";
  import type { WorkerModelSelection } from "@solus/contracts/settings";
  import { uuid } from "@solus/contracts/uuid";
  import { formatComboText } from "../../../lib/keybindings/match";
  import { toasts } from "../../../lib/toasts";
  import { Button } from "../../ui/button";
  import * as DropdownMenu from "../../ui/dropdown-menu";
  import { savedOrProblem, SETTING_NOT_SAVED } from "../lib/unsaved-settings";
  import PromptForm from "./PromptForm.svelte";
  import PromptRow from "./PromptRow.svelte";
  import { copyName, movedPrompt, unusedTemplates, type PromptDraft, type PromptEntry } from "./lib/prompt-entries";
  import { unsavedPrompts } from "./lib/unsaved-prompts.svelte";

  interface Props {
    listKey: string;
    noun: string;
    emptyText: string;
    entries: readonly PromptEntry[];
    templates: readonly PromptDraft[];
    newRunsOn?: WorkerModelSelection;
    namePlaceholder: string;
    promptPlaceholder: string;
    onSave: (entries: PromptEntry[]) => boolean;
  }
  let { listKey, noun, emptyText, entries, templates, newRunsOn, namePlaceholder, promptPlaceholder, onSave }: Props = $props();

  const NEW_ID = "new";
  const moveUpKey = formatComboText({ alt: true, code: "ArrowUp" });
  const moveDownKey = formatComboText({ alt: true, code: "ArrowDown" });
  const freeTemplates = $derived(unusedTemplates(templates, entries));
  const formKeyOf = (id: string) => `${listKey}/${id}`;

  let listEl = $state<HTMLElement | null>(null);
  let openId = $state<string | null>(
    untrack(() => [NEW_ID, ...entries.map((entry) => entry.id)].find((id) => unsavedPrompts.draftOf(formKeyOf(id))) ?? null),
  );

  export function add(): void {
    openId = NEW_ID;
  }

  async function focusRow(id: string | undefined) {
    await tick();
    const button = id ? listEl?.querySelector<HTMLElement>(`[data-prompt-edit="${CSS.escape(id)}"]`) : null;
    (button ?? listEl)?.focus();
  }

  function closeForm(id: string) {
    openId = null;
    void focusRow(id);
  }

  function store(next: PromptEntry[]): boolean {
    const isSaved = onSave(next);
    if (!isSaved) toasts.error(SETTING_NOT_SAVED);
    return isSaved;
  }

  function create(draft: PromptDraft): string | null {
    return savedOrProblem(onSave([...entries, { ...draft, id: uuid() }]));
  }

  function change(id: string, draft: PromptDraft): string | null {
    return savedOrProblem(onSave(entries.map((entry) => (entry.id === id ? { ...entry, ...draft } : entry))));
  }

  function move(id: string, offset: -1 | 1) {
    const next = movedPrompt(entries, id, offset);
    if (next && store(next)) void focusRow(id);
  }

  function duplicate(entry: PromptEntry) {
    const copy = { ...entry, id: uuid(), name: copyName(entry.name, entries) };
    const next = [...entries];
    next.splice(entries.indexOf(entry) + 1, 0, copy);
    if (store(next)) void focusRow(copy.id);
  }

  function remove(entry: PromptEntry) {
    const index = entries.indexOf(entry);
    const rest = entries.filter((other) => other.id !== entry.id);
    if (!store(rest)) return;
    unsavedPrompts.drop(formKeyOf(entry.id));
    if (openId === entry.id) openId = null;
    void focusRow((rest[index] ?? rest[index - 1])?.id);
    toasts.success(`Deleted “${entry.name}”`, {
      action: {
        label: "Undo",
        onAction: () => {
          if (entries.some((other) => other.id === entry.id)) return;
          const restored = [...entries];
          restored.splice(Math.min(index, restored.length), 0, entry);
          store(restored);
        },
      },
    });
  }

  function moveKey(event: KeyboardEvent, id: string) {
    if (!event.altKey || event.metaKey || event.ctrlKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    event.stopPropagation();
    move(id, event.key === "ArrowUp" ? -1 : 1);
  }
</script>

<div
  bind:this={listEl}
  tabindex="-1"
  class="@container/prompts min-w-0 divide-y divide-(--hairline) overflow-hidden rounded-lg border border-input outline-none"
  data-testid="{noun}-list"
>
  {#each entries as entry (entry.id)}
    {#if openId === entry.id}
      <PromptForm
        formKey={formKeyOf(entry.id)}
        title={entry.name || `Untitled ${noun}`}
        saved={entry}
        {namePlaceholder}
        {promptPlaceholder}
        deleteLabel="Delete {noun}"
        onSave={(draft) => change(entry.id, draft)}
        onClose={() => closeForm(entry.id)}
        onDelete={() => remove(entry)}
      />
    {:else}
      <PromptRow
        id={entry.id}
        name={entry.name || `Untitled ${noun}`}
        prompt={entry.prompt}
        runsOn={entry.runsOn}
        isUnsaved={!!unsavedPrompts.draftOf(formKeyOf(entry.id))}
        onEdit={() => (openId = entry.id)}
        onkeydown={(event) => moveKey(event, entry.id)}
      >
        {#snippet menu()}
          <DropdownMenu.Item disabled={entry === entries[0]} onSelect={() => move(entry.id, -1)}>
            Move up<DropdownMenu.Shortcut>{moveUpKey}</DropdownMenu.Shortcut>
          </DropdownMenu.Item>
          <DropdownMenu.Item disabled={entry === entries.at(-1)} onSelect={() => move(entry.id, 1)}>
            Move down<DropdownMenu.Shortcut>{moveDownKey}</DropdownMenu.Shortcut>
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => duplicate(entry)}>Duplicate</DropdownMenu.Item>
          <DropdownMenu.Item variant="destructive" onSelect={() => remove(entry)}>Delete</DropdownMenu.Item>
        {/snippet}
      </PromptRow>
    {/if}
  {/each}

  {#if openId === NEW_ID}
    <PromptForm
      formKey={formKeyOf(NEW_ID)}
      title="New {noun}"
      saved={{ name: "", prompt: "", ...(newRunsOn ? { runsOn: newRunsOn } : {}) }}
      isNew
      templates={freeTemplates}
      {namePlaceholder}
      {promptPlaceholder}
      onSave={create}
      onClose={() => closeForm(NEW_ID)}
    />
  {:else if entries.length === 0}
    <div class="flex min-h-14.5 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 text-[13px] text-(--solus-text-secondary)">
      <span>{emptyText} Start from a template:</span>
      <div class="flex flex-wrap items-center gap-1.5">
        {#each templates as template (template.name)}
          <Button
            variant="outline"
            size="sm"
            class="pointer-coarse:min-h-11"
            title={template.prompt}
            onclick={() => store([{ ...template, id: uuid() }])}
          >
            {template.name}
          </Button>
        {/each}
      </div>
    </div>
  {/if}
</div>
