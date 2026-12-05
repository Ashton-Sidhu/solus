<script lang="ts">
  import type { ChangeBreakdownPart, ChangeTotals } from "@solus/client-core/change-breakdown";
  import { churnShares } from "./change-breakdown";

  let { parts, total }: { parts: readonly ChangeBreakdownPart[]; total?: ChangeTotals } = $props();

  const shares = $derived(churnShares(parts));
</script>

{#snippet counts(additions: number, deletions: number)}
  <span class="text-right {additions ? 'text-(--solus-art-positive)' : 'text-(--solus-text-tertiary)'}">
    {additions ? `+${additions}` : "0"}
  </span>
  <span class="text-right {deletions ? 'text-(--solus-art-negative)' : 'text-(--solus-text-tertiary)'}">
    {deletions ? `−${deletions}` : "0"}
  </span>
{/snippet}

<div class="grid grid-cols-[auto_3.5rem_auto_auto] items-center gap-x-2.5 gap-y-1.5 px-1 py-1.5 font-normal tabular-nums">
  {#each parts as part, index (part.kind)}
    <span class="text-(--solus-text-secondary)">{part.label}</span>
    <span class="h-1 overflow-hidden rounded-full bg-[var(--wash-2)]" aria-hidden="true">
      <span class="block h-full rounded-full bg-(--solus-text-tertiary)" style:width="{shares[index]}%"></span>
    </span>
    {@render counts(part.additions, part.deletions)}
  {/each}
  {#if total}
    <span class="col-span-4 my-px h-px bg-[var(--hairline)]" aria-hidden="true"></span>
    <span class="font-medium text-(--solus-text-primary)">Total</span>
    <span></span>
    {@render counts(total.additions, total.deletions)}
  {/if}
</div>
