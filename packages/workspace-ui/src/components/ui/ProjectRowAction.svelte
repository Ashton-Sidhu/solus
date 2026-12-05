<script lang="ts">
  import { Check as CheckIcon, Trash2 as TrashIcon } from "@lucide/svelte";

  let {
    selected,
    label,
    onRemove,
  }: {
    selected: boolean;
    label: string;
    onRemove?: () => void;
  } = $props();
</script>

{#if selected || onRemove}
<span class="relative -my-1 -mr-1.5 size-7 shrink-0 items-center justify-center pointer-coarse:size-9 {selected ? 'flex' : 'hidden group-hover/project-row:flex group-focus-within/project-row:flex pointer-coarse:flex'}">
  {#if selected}
    <CheckIcon
      size={13}
      class="text-(--solus-accent) {onRemove ? 'group-hover/project-row:opacity-0 group-focus-within/project-row:opacity-0 pointer-coarse:opacity-0' : ''}"
    />
  {/if}
  {#if onRemove}
    <button
      type="button"
      class="absolute inset-0 flex items-center justify-center rounded-md text-(--solus-text-tertiary) opacity-0 hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) group-hover/project-row:opacity-100 group-focus-within/project-row:opacity-100 pointer-coarse:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-(--solus-accent)"
      title="Remove from projects"
      aria-label="Remove {label} from projects"
      onkeydown={(event) => {
        if (event.key === "Enter" || event.key === " ") event.stopPropagation();
      }}
      onclick={(event) => {
        event.stopPropagation();
        onRemove?.();
      }}
    >
      <TrashIcon size={13} />
    </button>
  {/if}
</span>
{/if}
