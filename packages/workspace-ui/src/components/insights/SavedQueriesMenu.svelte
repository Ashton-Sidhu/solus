<script lang="ts">
  import { Bookmark as BookmarkIcon, BookmarkPlus as SaveIcon, Trash2 as DeleteIcon } from "@lucide/svelte";
  import type { SavedMetricsQuery } from "@solus/contracts/observability-types";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import type { InsightsPreset } from "./lib/insights-queries";

  interface Props {
    presets: InsightsPreset[];
    saved: SavedMetricsQuery[];
    onPreset: (preset: InsightsPreset) => void;
    onSaved: (query: SavedMetricsQuery) => void;
    onDelete: (id: string) => void;
    onSaveCurrent: () => void;
  }

  let { presets, saved, onPreset, onSaved, onDelete, onSaveCurrent }: Props = $props();
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <Button {...props} variant="ghost" size="icon-sm" class="rounded-lg text-muted-foreground aria-expanded:bg-[var(--wash-2)] pointer-coarse:tap-area" title="Saved questions" aria-label="Saved questions">
        <BookmarkIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
      </Button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content side="bottom" align="end" sideOffset={8} class="max-h-[min(26rem,60vh)] w-72 max-w-[calc(100vw-2rem)] [&_.menu-row]:text-workspace-chrome">
    {#each presets as preset (preset.id)}
      <DropdownMenu.Item title={preset.description} onSelect={() => onPreset(preset)}>
        <span class="min-w-0 truncate">{preset.label}</span>
      </DropdownMenu.Item>
    {/each}
    {#if saved.length > 0}
      <DropdownMenu.Separator />
      {#each saved as query (query.id)}
        <div class="flex items-center gap-0.5">
          <DropdownMenu.Item class="min-w-0 flex-1" onSelect={() => onSaved(query)}>
            <span class="min-w-0 truncate" title={query.name}>{query.name}</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item class="shrink-0 px-2 text-muted-foreground" aria-label="Delete {query.name}" title="Delete" closeOnSelect={false} onSelect={() => onDelete(query.id)}>
            <DeleteIcon class="size-3.5" strokeWidth={1.5} aria-hidden="true" />
          </DropdownMenu.Item>
        </div>
      {/each}
    {/if}
    <DropdownMenu.Separator />
    <DropdownMenu.Item onSelect={onSaveCurrent}>
      <SaveIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
      Save this query
    </DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>
