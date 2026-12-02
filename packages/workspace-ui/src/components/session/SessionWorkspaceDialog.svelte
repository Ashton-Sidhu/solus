<script lang="ts">
  import { onMount } from "svelte";
  import { Dialog } from "bits-ui";
  import { FolderInput } from "@lucide/svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import type { SessionWorkspaceState } from "@solus/contracts/session-workspace";
  import { hosts, getWorkspaceContext } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import DirectoryPicker from "../pickers/DirectoryPicker.svelte";
  import { Button } from "../ui/button";

  let { target, onClose }: {
    target: { sessionId: string; serverId: string; recovery?: boolean; scratch?: boolean };
    onClose: () => void;
  } = $props();

  const workspace = getWorkspaceContext();
  const host = $derived(hosts.get(target.serverId));
  const api = $derived(serverConnections.apiFor(target.serverId));
  const hostLabel = $derived(host.capabilityRecord?.name ?? "Session host");
  const title = $derived(target.scratch ? "Continue without project" : target.recovery ? "Choose a replacement folder" : "Move to project");
  let workspaceState = $state<SessionWorkspaceState | null>(null);
  let error = $state("");
  let pending = $state(false);
  let browsing = $state(false);

  useScope("modal-dialog", { exclusive: true, pre: true });

  function close() {
    onClose();
    requestInputFocus({ tabId: workspace.tabIdForHostSession(target.sessionId, target.serverId) ?? undefined });
  }

  async function check() {
    pending = true;
    error = "";
    try {
      workspaceState = await api.sessionWorkspace({ sessionId: target.sessionId });
    } catch (reason) {
      error = reason instanceof Error ? reason.message : "Could not read the workspace folder.";
    } finally {
      pending = false;
    }
  }

  async function move(folder: string | null) {
    browsing = false;
    if (!workspaceState || pending) return;
    pending = true;
    error = "";
    try {
      await api.sessionWorkspace({
        sessionId: target.sessionId,
        move: { from: workspaceState.cwd, folder, onlyIfMissing: target.recovery },
      });
      close();
    } catch (reason) {
      error = reason instanceof Error ? reason.message : "Could not move the session.";
    } finally {
      pending = false;
    }
  }

  onMount(() => { void check(); });
</script>

{#if browsing}
  <DirectoryPicker open={true} onClose={() => browsing = false} onSelect={move}
    {title} actionLabel="Move session" {api} serverId={target.serverId}
    {hostLabel} initialPath={workspaceState?.initialPath} />
{:else}
  <Dialog.Root open={true} onOpenChange={(open) => { if (!open && !pending) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay class="fixed inset-0 z-[10008] modal-backdrop" />
      <Dialog.Content class="fixed left-1/2 top-[18vh] z-[10008] w-[min(31rem,calc(100vw-3rem))] -translate-x-1/2 rounded-2xl border border-(--solus-popover-border) bg-popover p-4 text-workspace-chrome text-popover-foreground shadow-[var(--solus-popover-shadow)]">
        <Dialog.Title class="font-medium">{title}</Dialog.Title>
        <Dialog.Description class="mt-1 text-sm text-muted-foreground">
          {target.scratch ? "This session will continue in an empty folder. Its conversation stays here."
            : "The conversation stays with this session. Files stay in their current folder."}
        </Dialog.Description>
        {#if workspaceState}
          <div class="mt-4 min-w-0 rounded-lg bg-muted px-3 py-2">
            <div class="text-xs text-muted-foreground">Current folder · {hostLabel}</div>
            <div class="break-all font-mono text-xs">{workspaceState.cwd}</div>
          </div>
          {#if workspaceState.busy}
            <p class="mt-3 text-sm text-muted-foreground">Wait for running and queued work to finish.</p>
          {:else if target.recovery && !workspaceState.missing}
            <p class="mt-3 text-sm text-muted-foreground">The workspace folder is available again.</p>
          {/if}
        {:else if pending}
          <p class="mt-3 text-sm text-muted-foreground" role="status">Checking folder…</p>
        {/if}
        {#if error}<p class="mt-3 text-sm text-destructive" role="alert">{error}</p>{/if}
        <div class="mt-4 flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="ghost" disabled={pending} onclick={close}>Cancel</Button>
          {#if !workspaceState || workspaceState.busy}
            <Button size="sm" variant="outline" disabled={pending} onclick={check}>Check again</Button>
          {:else if !target.recovery || workspaceState.missing}
            {#if target.scratch}
              <Button size="sm" disabled={pending} onclick={() => move(null)}>Continue</Button>
            {:else}
              {#if !target.recovery}
                <Button size="sm" variant="outline" disabled={pending} onclick={() => move(null)}>Continue without project</Button>
              {/if}
              <Button size="sm" disabled={pending} onclick={() => browsing = true}><FolderInput size={16} /> Choose folder</Button>
            {/if}
          {/if}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
{/if}
