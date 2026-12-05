<script lang="ts">
  import { Trash2 as DeleteIcon } from "@lucide/svelte";
  import CodebaseBadge from "../codebases/CodebaseBadge.svelte";
  import { ListAvatar } from "../ui/list-page";
  import type { ProjectRowSpec } from "./lib/project-rows";

  interface Props {
    row: ProjectRowSpec;
    selected: boolean;
    onSelect: () => void;
    onContextMenu: (event: MouseEvent) => void;
    onDelete: () => void;
  }
  let { row, selected, onSelect, onContextMenu, onDelete }: Props = $props();
</script>

{#snippet dot()}
  <span class="shrink-0 text-muted-foreground/50" aria-hidden="true">·</span>
{/snippet}

<div class="group/project-item relative h-[62px] w-full overflow-hidden rounded-lg" data-selected={selected}>
  <button
    type="button"
    class="@container/project-row flex h-full w-full min-w-0 cursor-pointer items-center overflow-hidden border-0 px-3 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [-webkit-tap-highlight-color:transparent] {selected
      ? 'bg-[color-mix(in_oklch,var(--foreground)_7%,var(--background))]'
      : 'bg-background hover:bg-[color-mix(in_oklch,var(--foreground)_3%,var(--background))]'}"
    aria-current={selected ? "true" : undefined}
    onclick={onSelect}
    oncontextmenu={onContextMenu}
    data-list-row
  >
    <span class="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5">
      <span class="row-span-2 inline-flex size-7 shrink-0"><CodebaseBadge mark={row.mark} /></span>
      <span class="truncate text-sm font-medium text-foreground" title={row.name}>{row.name}</span>
      <span class="flex shrink-0 items-center justify-end transition-opacity duration-150 {row.canDelete ? 'group-hover/project-item:opacity-0 group-focus-within/project-item:opacity-0 pointer-coarse:opacity-0' : ''}">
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
      <span class="hidden justify-self-end text-[11px] whitespace-nowrap text-muted-foreground tabular-nums transition-opacity duration-150 @min-[22rem]/project-row:inline {row.canDelete ? 'group-hover/project-item:opacity-0 group-focus-within/project-item:opacity-0 pointer-coarse:opacity-0' : ''}" title={row.timeTitle}>{row.time}</span>
    </span>
  </button>
  {#if row.canDelete}
    <button
      type="button"
      class="pointer-events-none absolute top-1/2 right-2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted-foreground opacity-0 transition-[opacity,color,background-color] duration-150 group-hover/project-item:pointer-events-auto group-hover/project-item:opacity-100 group-focus-within/project-item:pointer-events-auto group-focus-within/project-item:opacity-100 hover:bg-[var(--wash-3)] hover:text-destructive focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:pointer-events-auto pointer-coarse:size-9 pointer-coarse:opacity-100"
      aria-label="Delete {row.name}"
      title="Delete project"
      onclick={onDelete}
    >
      <DeleteIcon size={16} aria-hidden="true" />
    </button>
  {/if}
</div>
