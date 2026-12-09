<script lang="ts">
  import { untrack } from "svelte";
  import { getWorkspaceContext } from "../../contexts";
  import LazyConversationView from "./LazyConversationView.svelte";
  import SessionWindowPlaceholder from "../session-window/SessionWindowPlaceholder.svelte";
  import { conversationViewStates } from "./lib/conversation-view-state.svelte";
  import { mountedConversationTabIds } from "./lib/conversation-pool";

  let {
    active,
    surfaceVisible = active,
    showActions = true,
    bandAbove = true,
  }: {
    active: boolean;
    surfaceVisible?: boolean;
    showActions?: boolean;
    bandAbove?: boolean;
  } = $props();

  const session = getWorkspaceContext();
  const viewStates = conversationViewStates(session);

  let mountedTabIds = $state<string[]>([]);
  let presentedTabId = $state<string | null>(null);
  const retainedTabId = $derived.by(() => {
    if (!surfaceVisible || !presentedTabId || presentedTabId === session.activeTabId) return null;
    const presented = session.sessionFor(presentedTabId);
    const incoming = session.sessionFor(session.activeTabId);
    return presented && incoming && presented.organizationId === incoming.organizationId
      ? presentedTabId
      : null;
  });

  function present(tabId: string) {
    if (surfaceVisible && tabId === session.activeTabId) presentedTabId = tabId;
  }

  $effect(() => {
    if (!surfaceVisible || (presentedTabId && !session.tabs[presentedTabId])) presentedTabId = null;
  });

  $effect(() => {
    if (!retainedTabId) return;
    const timeout = setTimeout(() => { presentedTabId = null; }, 800);
    return () => clearTimeout(timeout);
  });

  $effect(() => {
    const openTabIds = session.tabOrder.filter((tabId) => !!session.tabs[tabId]);
    const activeTabId = session.activeTabId && session.tabs[session.activeTabId] ? session.activeTabId : null;
    const previous = untrack(() => mountedTabIds);
    const retained = retainedTabId;
    const recent = retained ? [retained, ...previous] : previous;
    const next = mountedConversationTabIds(recent, activeTabId, openTabIds, active, surfaceVisible);
    if (next.length === previous.length && next.every((tabId, index) => tabId === previous[index])) return;
    mountedTabIds = next;
    untrack(() => {
      const splitSession = session.chatSurfaceTabId ? session.sessionFor(session.chatSurfaceTabId) : undefined;
      for (const tabId of previous) {
        if (next.includes(tabId) || !session.tabs[tabId]) continue;
        if (splitSession && session.sessionFor(tabId) === splitSession) continue;
        if (session.sessionWindows.isOpen(session.tabs[tabId]?.sessionId)) continue;
        session.lifecycle.releaseOlderHistory(tabId);
      }
    });
  });
</script>

<div class="grid min-h-0 flex-1 grid-cols-1 grid-rows-1">
  {#each session.tabOrder as tabId (tabId)}
    {#if mountedTabIds.includes(tabId)}
      {@const isActiveTab = tabId === session.activeTabId}
      {@const isPreparing = isActiveTab && retainedTabId !== null}
      <div
        class="tab-slot col-start-1 row-start-1 flex h-full min-h-0 flex-col [contain-intrinsic-size:auto_62.5rem] [content-visibility:auto]"
        class:tab-hidden={!isActiveTab && tabId !== retainedTabId}
        class:opacity-0={isPreparing}
        inert={!isActiveTab || isPreparing}
      >
        {#if session.sessionWindows.isOpen(session.tabs[tabId]?.sessionId)}
          <div class="contents" {@attach isActiveTab ? () => present(tabId) : undefined}>
            <SessionWindowPlaceholder sessionId={session.tabs[tabId].sessionId} />
          </div>
        {:else}
          <LazyConversationView
            {tabId}
            surfaceVisible={surfaceVisible && isActiveTab}
            {showActions}
            {bandAbove}
            keepTranscriptVisible={tabId === presentedTabId}
            onReady={() => present(tabId)}
            viewState={viewStates.forTab(tabId)}
          />
        {/if}
      </div>
    {/if}
  {/each}
</div>

<style>
  .tab-hidden {
    display: none !important;
  }
</style>
