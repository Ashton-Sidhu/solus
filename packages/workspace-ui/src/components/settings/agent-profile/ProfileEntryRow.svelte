<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    label: string;
    detail: string;
    isPath?: boolean;
    mark: Snippet;
    action: Snippet;
    testId?: string;
  }

  let { label, detail, isPath = false, mark, action, testId }: Props = $props();
</script>

<div class="flex min-w-0 items-center gap-3 px-4 py-3" data-testid={testId}>
  {@render mark()}
  <div class="flex min-w-0 flex-1 flex-col">
    <span class="truncate text-workspace-chrome font-medium text-foreground {isPath ? 'font-mono' : ''}" title={label}>{label}</span>
    <span class="truncate text-chrome-dense text-(--solus-text-tertiary)" title={detail}>{detail}</span>
  </div>
  <div class="flex shrink-0 items-center gap-2">{@render action()}</div>
</div>
