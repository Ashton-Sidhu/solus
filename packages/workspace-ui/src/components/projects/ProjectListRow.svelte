<script lang="ts">
  import CodebaseBadge from "../codebases/CodebaseBadge.svelte";
  import { ListAvatar } from "../ui/list-page";
  import type { ProjectRowSpec } from "./lib/project-rows";

  interface Props {
    row: ProjectRowSpec;
    split: boolean;
    selected: boolean;
    onSelect: () => void;
  }
  let { row, split, selected, onSelect }: Props = $props();
</script>

{#snippet dot()}
  <span class="shrink-0 text-muted-foreground/50" aria-hidden="true">·</span>
{/snippet}

<div class="relative w-full overflow-hidden rounded-lg {split ? 'h-[76px]' : 'h-[62px]'}" data-selected={selected}>
  <button
    type="button"
    class="@container/project-row flex h-full w-full min-w-0 cursor-pointer items-center overflow-hidden border-0 px-3 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [-webkit-tap-highlight-color:transparent] {selected
      ? 'bg-[color-mix(in_oklch,var(--foreground)_7%,var(--background))]'
      : 'bg-background hover:bg-[color-mix(in_oklch,var(--foreground)_3%,var(--background))]'}"
    aria-current={selected ? "true" : undefined}
    onclick={onSelect}
    data-list-row
  >
    <span class="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5">
      <span class="row-span-2 inline-flex size-7 shrink-0"><CodebaseBadge mark={row.mark} /></span>
      <span class="truncate text-sm font-medium text-foreground" title={row.name}>{row.name}</span>
      <span class="flex shrink-0 items-center justify-end">
        {#if row.person}<ListAvatar person={row.person} size={19} />{/if}
      </span>
      <span class="col-start-2 flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-xs text-muted-foreground">
        <span class="min-w-0 truncate" title={row.folders}>{row.folders}</span>
        {#if row.here}
          <span class="flex shrink-0 items-center gap-1.5">
            {@render dot()}
            <span>{row.here}</span>
          </span>
        {/if}
      </span>
      <span class="hidden justify-self-end text-[11px] whitespace-nowrap text-muted-foreground tabular-nums @min-[22rem]/project-row:inline" title={row.timeTitle}>{row.time}</span>
    </span>
  </button>
</div>
