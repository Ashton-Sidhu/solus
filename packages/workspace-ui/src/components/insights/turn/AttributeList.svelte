<script lang="ts">
  import type { AttributeRow } from "../lib/attribute-rows";

  let { rows, onOpenTask }: { rows: AttributeRow[]; onOpenTask?: (taskId: string) => void } = $props();
</script>

<dl class="text-insights-table">
  {#each rows as row (row.key)}
    <div class="flex min-h-6.5 items-center gap-3">
      <dt class="w-33 shrink-0 truncate text-muted-foreground">{row.label}</dt>
      <dd
        class="min-w-0 flex-1 truncate select-text {row.mono ? 'font-mono text-insights-chrome' : ''} {row.tone === 'failure'
          ? 'text-(--failure)'
          : row.tone === 'warning'
            ? 'text-(--warning)'
            : ''}"
        title={row.note}
      >
        {#if row.taskId && onOpenTask}
          {@const taskId = row.taskId}
          <button type="button" class="max-w-full cursor-pointer truncate underline decoration-(--hairline-strongest) underline-offset-2 hover:decoration-current" onclick={() => onOpenTask(taskId)}>
            {row.value}
          </button>
        {:else}
          {row.value}
        {/if}
      </dd>
    </div>
  {/each}
</dl>
