<script lang="ts">
  import { ArrowDown as MoveDownIcon, ArrowUp as MoveUpIcon, Plus as AddIcon, Trash2 as DeleteIcon } from "@lucide/svelte";
  import type { SavedLens } from "@solus/contracts/review";
  import { uuid } from "@solus/contracts/uuid";
  import { getSettingsContext } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { LENS_TEMPLATES } from "../review/lib/lens-surface";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import EditorField from "../code-editor/EditorField.svelte";

  /**
   * Saved lenses: named prompts the Lens tab offers on every review
   * (docs/plans/review-lenses.md). Editing one here never changes a lens that
   * was already made from it — the lens keeps its own copy of the prompt.
   */
  const settings = getSettingsContext();
  const lenses = $derived(settings.savedLenses);
  const unusedTemplates = $derived(
    LENS_TEMPLATES.filter((template) => !lenses.some((lens) => lens.name === template.name)),
  );

  function save(next: SavedLens[]) {
    settings.setPersonal("savedLenses", next);
  }

  function change(id: string, patch: Partial<Omit<SavedLens, "id">>) {
    save(lenses.map((lens) => (lens.id === id ? { ...lens, ...patch } : lens)));
  }

  function move(index: number, offset: -1 | 1) {
    const next = [...lenses];
    const [lens] = next.splice(index, 1);
    next.splice(index + offset, 0, lens);
    save(next);
    requestInputFocus();
  }

  function remove(id: string) {
    save(lenses.filter((lens) => lens.id !== id));
    requestInputFocus();
  }

  /** A blank lens takes focus so the user can name it straight away. */
  let blankLensId = $state<string | null>(null);

  function add(template?: Omit<SavedLens, "id">) {
    const id = uuid();
    blankLensId = template ? null : id;
    save([...lenses, { id, ...(template ?? { name: "", prompt: "" }) }]);
  }
</script>

<div class="flex flex-col gap-2.5" data-testid="saved-lenses">
  {#each lenses as lens, index (lens.id)}
    <EditorField
      language="markdown"
      label={lens.name ? `${lens.name} prompt` : "Lens prompt"}
      value={lens.prompt}
      onChange={(value) => change(lens.id, { prompt: value })}
      placeholder="Describe the view you want for every change: what to show, how to lay it out, what to link."
    >
      {#snippet heading()}
        <Input
          value={lens.name}
          placeholder="Untitled lens"
          aria-label="Lens name"
          autofocus={lens.id === blankLensId}
          bare
          class="h-6 min-w-0 flex-1 font-medium text-workspace-chrome text-(--solus-text-primary)"
          oninput={(event) => change(lens.id, { name: event.currentTarget.value })}
        />
      {/snippet}
      {#snippet actions()}
        <div class="flex items-center opacity-0 transition-opacity group-focus-within/editor-field:opacity-100 group-hover/editor-field:opacity-100 pointer-coarse:opacity-100">
          <Button
            variant="ghost"
            size="icon-xs"
            class="text-(--solus-text-tertiary) pointer-coarse:tap-area"
            aria-label="Move {lens.name || 'lens'} up"
            title="Move up"
            disabled={index === 0}
            onclick={() => move(index, -1)}
          >
            <MoveUpIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            class="text-(--solus-text-tertiary) pointer-coarse:tap-area"
            aria-label="Move {lens.name || 'lens'} down"
            title="Move down"
            disabled={index === lenses.length - 1}
            onclick={() => move(index, 1)}
          >
            <MoveDownIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Delete {lens.name || 'lens'}"
            title="Delete"
            class="text-(--solus-text-tertiary) hover:text-destructive pointer-coarse:tap-area"
            onclick={() => remove(lens.id)}
          >
            <DeleteIcon />
          </Button>
        </div>
      {/snippet}
    </EditorField>
  {/each}

  <div class="-ml-2 flex flex-wrap items-center gap-1">
    <Button variant="ghost" size="sm" class="pointer-coarse:min-h-11" onclick={() => add()}>
      <AddIcon />
      Add lens
    </Button>
    {#if unusedTemplates.length > 0}
      <span class="mx-1.5 h-3.5 w-px bg-border" aria-hidden="true"></span>
      <span class="pr-1 text-chrome-dense text-(--solus-text-tertiary)">From a template</span>
      {#each unusedTemplates as template (template.name)}
        <Button variant="outline" size="xs" class="rounded-full text-(--solus-text-secondary) pointer-coarse:min-h-11" title={template.prompt} onclick={() => add(template)}>
          {template.name}
        </Button>
      {/each}
    {/if}
  </div>
</div>
