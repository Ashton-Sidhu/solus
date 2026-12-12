<script module lang="ts">
  export function prCountLabel(count: number) {
    return `${count} ${count === 1 ? "session" : "sessions"} with a pull request`;
  }
</script>

<script lang="ts">
  import { GitPullRequest } from "@lucide/svelte";
  let { count }: { count: number } = $props();
</script>

{#if count}
  <span class="inline-flex shrink-0 items-center gap-1 text-chrome-shelf text-muted-foreground tabular-nums" title={prCountLabel(count)}>
    <GitPullRequest size={13} aria-hidden="true" />
    <span aria-hidden="true">{count}</span>
    <span class="sr-only">{prCountLabel(count)}</span>
  </span>
{/if}
