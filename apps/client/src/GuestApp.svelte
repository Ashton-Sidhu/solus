<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { Link2Off } from '@lucide/svelte';
  import { createAppCore } from '@solus/workspace-ui/contexts/app/app-core';
  import { initializeRuntime } from '@solus/workspace-ui/contexts/app/runtime-boot';
  import { setupAgentEvents } from '@solus/workspace-ui/hooks/agentEvents.svelte';
  import { sharesStore, serversStore } from '@solus/workspace-ui/contexts';
  import { presenceStore } from '@solus/workspace-ui/contexts/presence/presence.store.svelte';
  import { setPopoverLayer } from '@solus/workspace-ui/components/popoverLayer.svelte';
  import { activeSurface } from '@solus/workspace-ui/contexts/workspace/routing/location';
  import * as Tooltip from '@solus/workspace-ui/components/ui/tooltip';
  import * as Empty from '@solus/workspace-ui/components/ui/empty';
  import SessionPrompts from '@solus/workspace-ui/components/session/SessionPrompts.svelte';
  import WorkPane from '@solus/workspace-ui/components/work/WorkPane.svelte';
  import SelectionContextMenu from '@solus/workspace-ui/components/conversation/SelectionContextMenu.svelte';
  import WebDesktopLayout from './shell/desktop/WebDesktopLayout.svelte';
  import { GuestShell } from './shell/guest-shell.svelte';
  import { guestBoot, type GuestShare } from './lib/guest-boot.svelte';
  import { createWebAttachments } from './components/input/lib/attachments';
  import { installGlobalDispatcher } from '@solus/workspace-ui/lib/keybindings/use-keybinding.svelte';

  let { serverId, share }: { serverId: string; share: GuestShare } = $props();
  const { settings, session, sessionSidebarStore, keybindings } = createAppCore(new GuestShell(untrack(() => share.resource.kind)));
  installGlobalDispatcher(keybindings, () => settings.keybindings, ['conversation']);
  serversStore.trackConnections();
  setupAgentEvents(session);
  const { attachFile } = createWebAttachments(session);
  let overlayEl: HTMLElement | null = $state(null);
  setPopoverLayer({ get el() { return overlayEl; } });
  const sharedSessionId = $derived(share.resource.kind === 'session' ? share.resource.id : null);
  const activeWork = $derived.by(() => {
    for (const pane of session.router.panes) {
      const ref = activeSurface(pane);
      if (ref?.name === 'work') return { params: ref.params, paneId: pane.id };
    }
    return null;
  });
  const readOnlyReason = $derived(guestBoot.revoked
    ? 'This link no longer works'
    : guestBoot.live ? null : 'The computer this session runs on is offline. You can read it; prompts resume when it is back.');

  onMount(() => presenceStore.listen());
  $effect(() => presenceStore.reportWorkspaceFocus(session));

  onMount(() => {
    void sharesStore.load(serverId, share.resource);
    const stopRuntime = initializeRuntime(session, sessionSidebarStore);
    if (sharedSessionId) void session.revealSession(sharedSessionId, serverId);
    else session.openRoute({ name: 'work', params: { workId: share.resource.id, serverId } });
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => settings.setSystemTheme(media.matches);
    apply();
    media.addEventListener('change', apply);
    return () => {
      stopRuntime();
      media.removeEventListener('change', apply);
    };
  });
</script>

<Tooltip.Provider>
  <div
    bind:this={overlayEl}
    class="guest-pane relative flex h-dvh min-h-0 flex-col overflow-hidden bg-(--solus-container-bg) pt-[env(safe-area-inset-top)] text-workspace-chrome text-foreground"
    data-testid="guest-shell"
  >
    <main class="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="guest-main">
      {#if sharedSessionId}
        <SelectionContextMenu readOnly={!!readOnlyReason} />
        <WebDesktopLayout onAttachFile={attachFile} {readOnlyReason} />
      {:else if activeWork}
        <WorkPane params={activeWork.params} paneId={activeWork.paneId} />
      {:else}<p class="p-6 text-muted-foreground" role="status">Opening the document…</p>{/if}
    </main>

    {#if guestBoot.revoked}
      <div class="fixed inset-0 z-[10008] grid place-items-center bg-(--background)/95 px-6" role="alertdialog" aria-label="This link no longer works" data-testid="guest-revoked">
        <Empty.Root class="max-w-sm flex-none border">
          <Empty.Header><Empty.Media variant="icon"><Link2Off /></Empty.Media><Empty.Title>This link no longer works</Empty.Title><Empty.Description>The person who shared it removed or replaced the link. Ask for the current link.</Empty.Description></Empty.Header>
        </Empty.Root>
      </div>
    {/if}
  </div>
  <SessionPrompts />
</Tooltip.Provider>

<style>
  .guest-pane { container: pane / inline-size; }
</style>
