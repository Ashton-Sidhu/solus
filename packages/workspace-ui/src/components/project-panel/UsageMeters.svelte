<script lang="ts">
  import { ChevronRight as ChevronRightIcon, Code as CodeIcon } from "@lucide/svelte";
  import { Progress } from "../ui/progress";
  import { getWorkspaceContext } from "../../contexts";
  import ClaudeIcon from "../ClaudeIcon.svelte";
  import OpenAIBlossom from "../pickers/OpenAIBlossom.svelte";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { conversationViewStates } from "../conversation/lib/conversation-view-state.svelte";
  import type { ProviderUsage, UsageMeter } from "./lib/usage-meters";

  let { sourceId, row }: { sourceId: string; row: ProviderUsage } = $props();
  const workspace = getWorkspaceContext();
  const view = $derived(workspace.tabs[sourceId] ? conversationViewStates(workspace).forTab(sourceId) : null);
  let draftClaudeAndGptQuotaExpanded = $state(false);
  const claudeAndGptQuotaExpanded = $derived(view?.claudeAndGptQuotaExpanded ?? draftClaudeAndGptQuotaExpanded);
  function toggleClaudeAndGptQuota() {
    if (view) view.claudeAndGptQuotaExpanded = !claudeAndGptQuotaExpanded;
    else draftClaudeAndGptQuotaExpanded = !claudeAndGptQuotaExpanded;
  }
  const barTone = {
    ok: "[&_[data-slot=progress-indicator]]:bg-(--solus-status-complete)",
    low: "[&_[data-slot=progress-indicator]]:bg-(--solus-status-running)",
    spent: "[&_[data-slot=progress-indicator]]:bg-(--solus-status-error)",
  } satisfies Record<string, string>;
</script>

{#snippet windowMeters(meters: UsageMeter[])}
  <div class="flex flex-col gap-1.5 pt-0.5 pb-1.5">
    {#each meters as meter (meter.key)}
      <div class="flex flex-col gap-[0.1875rem]">
        <div class="flex items-baseline gap-1.5 text-chrome-dense">
          <span class="shrink-0 text-(--solus-text-secondary)">{meter.label}</span>
          {#if meter.resetPhrase}
            <span class="truncate text-(--solus-text-tertiary)">{meter.resetPhrase}</span>
          {/if}
          <span class="ml-auto shrink-0 tabular-nums text-(--solus-text-tertiary)">
            {meter.remainingPercent > 0 && meter.remainingPercent < 1 ? "<1" : Math.round(meter.remainingPercent)}%
          </span>
        </div>
        <Progress
          value={meter.remainingPercent}
          aria-label={`${meter.label} quota remaining`}
          class="h-[0.1875rem] bg-(--solus-surface-hover) {barTone[meter.tone]}"
        />
      </div>
    {/each}
  </div>
{/snippet}

<button
  type="button"
  onclick={() => workspace.showSettings("usage", "click")}
  aria-label="Open usage details for {row.label}"
  class="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-[0.3125rem] text-left text-(--solus-text-secondary) transition-colors hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) focus-visible:outline focus-visible:outline-(--solus-accent)"
>
  <span
    class="flex size-4 shrink-0 items-center justify-center {row.provider ===
    'codex'
      ? 'rounded-full bg-white'
      : ''}"
  >
    {#if row.provider === "claude-code"}
      <ClaudeIcon size={16} />
    {:else if row.provider === "codex"}
      <OpenAIBlossom size={14} onWhite />
    {:else if row.provider === "antigravity"}
      <ProviderMark mark="antigravity" size={16} transparent />
    {:else}
      <CodeIcon size={16} class="text-neutral-700 dark:text-neutral-300" />
    {/if}
  </span>
  <span class="min-w-0 flex-1 truncate">{row.label}</span>
</button>
{#if row.groups}
  <div class="pr-2 pb-1 pl-8">
    {#if row.groups.checkedAt}
      <p class="pb-1 text-chrome-dense text-(--solus-text-tertiary)">Last known limits · {row.groups.checkedAt}</p>
    {/if}
    {#each row.groups.visible as group (group.id)}
      <div class="text-chrome-dense font-medium text-(--solus-text-secondary)">{group.label}</div>
      {@render windowMeters(group.meters)}
    {/each}
    {#if row.groups.claudeAndGpt}
      <button
        type="button"
        aria-expanded={claudeAndGptQuotaExpanded}
        onclick={toggleClaudeAndGptQuota}
        class="-ml-1 flex min-h-6 items-center gap-1 rounded-sm px-1 text-chrome-dense text-(--solus-text-secondary) hover:bg-(--solus-surface-hover) focus-visible:outline focus-visible:outline-(--solus-accent)"
      >
        <ChevronRightIcon size={12} class={claudeAndGptQuotaExpanded ? "rotate-90" : ""} />
        {row.groups.claudeAndGpt.label}
      </button>
      {#if claudeAndGptQuotaExpanded}
        {@render windowMeters(row.groups.claudeAndGpt.meters)}
      {/if}
    {/if}
  </div>
{:else}
  <div class="pr-2 pl-8" class:opacity-60={row.stale}>
    {@render windowMeters(row.meters)}
  </div>
{/if}
