<script lang="ts">
  import { sessionListStore } from "../../contexts/workspace/session-list.store.svelte";
  import { useRecentSessionSwitcher } from "./lib/recent-session-switcher.svelte";
  import SessionRowHost from "./SessionRowHost.svelte";
  import SessionStatusGlyph from "./SessionStatusGlyph.svelte";
  import SidebarProviderStack from "./SidebarProviderStack.svelte";

  const switcher = useRecentSessionSwitcher();
  const highlighted = $derived(switcher.choices[switcher.selected]);

  function reveal(element: HTMLElement) {
    element.scrollIntoView({ block: "nearest" });
  }
</script>

<div class="sr-only" role="status">
  {#if highlighted}
    {highlighted.row.title}, {highlighted.row.projectLabel}, {switcher.selected + 1} of {switcher.choices.length}
  {/if}
</div>

{#if highlighted}
  <div class="pointer-events-none fixed inset-0 z-[10020] flex items-start justify-center pt-[12vh] bg-background/50">
    <div class="flex max-h-[66vh] w-[30rem] max-w-[calc(100vw-3rem)] flex-col overflow-hidden rounded-2xl border border-(--solus-popover-border) bg-(--solus-popover-bg) shadow-(--solus-popover-shadow)">
      <div class="flex items-center justify-between gap-3 border-b border-(--solus-menu-hairline) px-5 py-3">
        <span class="text-workspace-chrome font-medium text-(--solus-text-primary)">Recent sessions</span>
        <span class="text-chrome-dense text-(--solus-text-tertiary)">Release Ctrl to open · Esc to cancel</span>
      </div>
      <ol class="overflow-y-auto p-2" aria-label="Recent sessions">
        {#each switcher.choices as { sessionId, row }, index (sessionId)}
          {@const tabId = row.tabIds[0]}
          {@const child = tabId ? switcher.sidebar.childForTab(tabId) : null}
          {@const listed = sessionListStore.listed(sessionId)}
          {@const live = switcher.sidebar.liveFactsOf({ sessionId, tabId, serverId: row.serverId }, row.attention)}
          <li
            aria-current={index === switcher.selected}
            {@attach index === switcher.selected ? reveal : undefined}
            class="flex items-center gap-3 rounded-lg px-3 py-2 text-(--solus-text-secondary) aria-[current=true]:bg-(--solus-surface-hover) aria-[current=true]:text-(--solus-text-primary)"
          >
            <SessionStatusGlyph attention={row.attention} {live} />
            <div class="min-w-0 flex-1">
              <div class="truncate text-workspace-chrome">{row.title}</div>
              <div class="flex items-center gap-2 text-chrome-dense text-muted-foreground">
                <SidebarProviderStack provider={child?.provider ?? row.provider} earlierProviders={listed?.earlierProviders} />
                <span class="truncate">{row.projectLabel}</span>
                <SessionRowHost serverId={row.serverId} form="full" />
              </div>
            </div>
          </li>
        {/each}
      </ol>
    </div>
  </div>
{/if}
