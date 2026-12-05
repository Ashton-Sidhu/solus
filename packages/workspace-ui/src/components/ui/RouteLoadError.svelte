<script lang="ts">
  import { TriangleAlert as WarningIcon } from "@lucide/svelte";
  import PageEmpty from "./PageEmpty.svelte";
  import { Button } from "./button";

  let {
    error,
    onRetry,
    compact = false,
  }: {
    error: unknown;
    onRetry: () => void;
    compact?: boolean;
  } = $props();

  const detail = $derived(
    error instanceof Error ? error.message : String(error),
  );
</script>

<PageEmpty
  icon={WarningIcon}
  tone="muted"
  title="Couldn’t load this page."
  {compact}
>
  {detail}
  {#snippet actions()}
    <Button type="button" variant="outline" onclick={onRetry}>Try again</Button>
  {/snippet}
</PageEmpty>
