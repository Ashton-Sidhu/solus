<script lang="ts">
  import { getWorkspaceContext } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import EditorInputCard from "../input/EditorInputCard.svelte";
  import AsidePaneShell from "../layout/AsidePaneShell.svelte";
  import LazyConversationView from "./LazyConversationView.svelte";
  import SessionWindowPlaceholder from "../session-window/SessionWindowPlaceholder.svelte";
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";

  let {
    params,
    paneId,
    surfaceVisible = true,
    onAttachFile,
    onScreenshot,
  }: RouteSurfaceProps<"chat"> = $props();

  const session = getWorkspaceContext();

  const tabId = $derived(params.sessionId ? (session.tabIdForSession(params.sessionId) ?? null) : null);
  $effect(() => {
    if (tabId || !session.router.pane(paneId)) return;
    const sessionId = params.sessionId;
    session.router.closeSurfacesWhere((ref) => ref.name === "chat" && ref.params.sessionId === sessionId);
  });

  async function attachFile(conversationTabId: string) {
    if (onAttachFile) {
      await onAttachFile(conversationTabId);
      return;
    }
    const files = await session.apiFor(conversationTabId).attachFiles(
      session.ctxFor(conversationTabId),
    );
    if (!files || files.length === 0) return;
    session.addAttachments(files, conversationTabId);
  }

  function closeConversationPane() {
    session.closeChatSurface();
    requestInputFocus();
  }
</script>

{#if tabId}
  {@const conversationTabId = tabId}
  <AsidePaneShell
    {paneId}
    tabId={conversationTabId}
    {surfaceVisible}
    onClose={closeConversationPane}
    closeLabel="Close conversation pane"
  >
    {#snippet body()}
      {#if session.sessionWindows.isOpen(session.tabs[conversationTabId]?.sessionId)}
        <SessionWindowPlaceholder sessionId={session.tabs[conversationTabId].sessionId} />
      {:else}
        <div class="contents" data-composer-column>
          <div class="flex min-h-0 flex-1 flex-col">
            <LazyConversationView
              tabId={conversationTabId}
              forceVisible
              {surfaceVisible}
              {paneId}
            />
          </div>

          <div class="split-input-dock shrink-0 px-4 pt-1.5 pb-2.5" data-composer-dock>
            <EditorInputCard
              active={surfaceVisible}
              class="mx-auto max-w-(--solus-reading-max)"
              tabId={conversationTabId}
              {paneId}
              onAttachFile={() => attachFile(conversationTabId)}
              onScreenshot={onScreenshot
                ? () => onScreenshot(conversationTabId)
                : null}
            />
          </div>
        </div>
      {/if}
    {/snippet}
  </AsidePaneShell>
{/if}
