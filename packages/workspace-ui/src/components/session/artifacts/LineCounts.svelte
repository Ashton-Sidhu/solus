<script lang="ts">
  interface Props {
    additions: number;
    deletions: number;
    columns?: boolean;
    class?: string;
  }
  let { additions, deletions, columns = false, class: className = "" }: Props = $props();
</script>

{#if columns}
  <span class="grid shrink-0 grid-cols-[6ch_6ch] text-right text-xs tabular-nums {className}">
    <span class="text-(--solus-diff-added-text-vivid)">{additions > 0 ? `+${additions}` : ""}</span>
    <span class="text-(--solus-diff-removed-text-vivid)">{deletions > 0 ? `−${deletions}` : ""}</span>
  </span>
{:else}
  <span class="shrink-0 text-xs tabular-nums {className}">
    {#if additions > 0}<span class="text-(--solus-diff-added-text-vivid)">+{additions}</span>{/if}
    {#if deletions > 0}<span class="text-(--solus-diff-removed-text-vivid)">−{deletions}</span>{/if}
  </span>
{/if}
