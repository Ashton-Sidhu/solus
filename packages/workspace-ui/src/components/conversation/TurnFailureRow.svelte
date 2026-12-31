<script lang="ts">
  import { CircleAlert as WarningCircleIcon } from "@lucide/svelte";
  import ActivityRow from "./ActivityRow.svelte";

  let { detail }: { detail: string } = $props();
</script>

{#snippet failedDetail()}{detail}{/snippet}

<ActivityRow
  stacked
  glyphClass="is-destructive"
  target={detail ? failedDetail : undefined}
  multilineTarget
  proseTarget
  foregroundTarget
  testid="turn-end-failed"
>
  {#snippet glyph()}<WarningCircleIcon size={14} />{/snippet}
  {#snippet label()}<span class="text-(--solus-text-primary)">Failed</span>{/snippet}
</ActivityRow>
