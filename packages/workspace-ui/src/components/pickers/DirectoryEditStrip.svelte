<script lang="ts">
  import { Trash2 as TrashIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import type { DirectoryEdits } from "./lib/directory-edits.svelte";

  interface Props {
    edits: DirectoryEdits;
    onSettled: () => void;
  }

  let { edits, onSettled }: Props = $props();

  const removal = $derived(edits.edit?.kind === "trash" || edits.edit?.kind === "delete" ? edits.edit : null);
  let confirmEl: HTMLButtonElement | null = $state(null);

  $effect(() => {
    if (removal) requestAnimationFrame(() => confirmEl?.focus());
  });

  function cancel() {
    edits.cancel();
    onSettled();
  }

  async function commit() {
    await edits.commit();
    if (!edits.edit) onSettled();
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Tab") return;
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    } else if (e.key === "Enter") {
      e.preventDefault();
      void commit();
    }
  }
</script>

{#if removal}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="mx-4 mt-2 flex shrink-0 flex-col gap-1.5 rounded-lg py-1.5 pl-3 pr-1.5 shadow-[inset_0_0_0_0.5px_var(--hairline-strongest)]"
    role="group"
    aria-label="Remove folder"
    onkeydown={handleKeyDown}
  >
    <div class="flex min-w-0 items-center gap-2">
      <TrashIcon size={14} class="shrink-0 text-destructive" />
      <span class="min-w-0 flex-1 text-pretty text-[0.8125rem]">
        {#if removal.kind === "trash"}
          Move “{removal.entry.name}” to the Trash?
        {:else}
          This host has no Trash. Delete “{removal.entry.name}” and everything in it permanently?
        {/if}
      </span>
      <div class="flex shrink-0 items-center gap-1.5">
        <Button variant="ghost" size="sm" class="text-[0.8125rem]" onclick={cancel}>Cancel</Button>
        <Button
          bind:ref={confirmEl}
          variant="destructive"
          size="sm"
          class="text-[0.8125rem]"
          disabled={edits.isBusy}
          onclick={() => void commit()}
        >
          {removal.kind === "trash" ? "Move to Trash" : "Delete permanently"}
        </Button>
      </div>
    </div>
    {#if edits.error}
      <span class="pb-1 text-pretty text-xs text-(--solus-status-error)" role="alert">{edits.error}</span>
    {/if}
  </div>
{/if}
