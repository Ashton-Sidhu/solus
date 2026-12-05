<script lang="ts">
  import * as TooltipUI from "../ui/tooltip";
  import type { CodebaseTooltip } from "./lib/codebase-choice";

  let { details }: { details: CodebaseTooltip } = $props();
</script>

<TooltipUI.Content side="right" class="max-w-72 flex-col items-start gap-0.5 py-1 text-left font-normal">
  <span class="max-w-full truncate font-medium text-(--solus-text-primary)">{details.name}</span>
  {#each details.folders as folder, index (index)}
    <span class="flex max-w-full min-w-0 gap-1.5 text-(--solus-text-secondary)">
      <span class="min-w-0 truncate">{folder.name}</span>
      <span class="shrink-0 text-(--solus-text-tertiary)">{folder.host ?? "Unknown host"}</span>
    </span>
  {/each}
  {#if details.more > 0}
    <span class="text-(--solus-text-tertiary)">and {details.more} more</span>
  {/if}
</TooltipUI.Content>
