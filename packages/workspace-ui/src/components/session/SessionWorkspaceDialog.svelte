<script lang="ts">
  import type { SessionWorkspaceTarget } from "../../contexts/workspace/workspace-ui.store.svelte";
  import { onMount } from "svelte";
  import { Dialog } from "bits-ui";
  import { FolderInput, FolderOpen } from "@lucide/svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import type { SessionWorkspaceState } from "@solus/contracts/session-workspace";
  import { projectsStore, hosts, getSettingsContext, foldersStore, runtime } from "../../contexts";
  import { isFolderMissing } from "../../contexts/projects/project-items";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import DirectoryPicker from "../pickers/DirectoryPicker.svelte";
  import { workspaceDestinations } from "@solus/client-core/project-destination-search";
  import { Button } from "../ui/button";
  import MoveProjectPicker from "./MoveProjectPicker.svelte";

  let { target, onClose }: {
    target: SessionWorkspaceTarget;
    onClose: () => void;
  } = $props();

  const settings = getSettingsContext();
  const host = $derived(hosts.get(target.serverId));
  const api = $derived(serverConnections.apiFor(target.serverId));
  const hostLabel = $derived(host.name ?? "Session host");
  const title = $derived(target.scratch ? "Continue without project" : target.recovery ? "Choose a replacement folder" : "Move to project");
  let workspaceState = $state<SessionWorkspaceState | null>(null);
  let error = $state("");
  let pending = $state(true);

  const anchor = $derived.by(() => {
    const point = target.anchor;
    return point ? { getBoundingClientRect: () => new DOMRect(point.x, point.y, 0, 0) } : undefined;
  });
  let movingTo = $state<string | null>();
  let browsing = $state(false);

  const picksProject = $derived(!target.recovery && !target.scratch);
  const showsPicker = $derived(picksProject && (workspaceState ? !workspaceState.busy : pending));
  const destinations = $derived(workspaceState && picksProject
    ? workspaceDestinations({
      projects: projectsStore.items.filter((item) => !isFolderMissing(item)),
      folders: foldersStore.projectsFor(target.serverId),
      hostId: projectsStore.hosts.find((entry) => entry.serverId === target.serverId)?.hostId ?? undefined,
      cwd: workspaceState.cwd,
      pinnedIds: settings.pinnedProjectIds,
      lastUsedAt: (item) => projectsStore.lastUsedAt(item),
    }) : []);
  useScope("modal-dialog", { exclusive: true, pre: true });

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
    movingTo = folder;
    error = "";
    try {
      await api.sessionWorkspace({
        sessionId: target.sessionId,
        move: { from: workspaceState.cwd, folder, onlyIfMissing: target.recovery },
      });
      onClose();
    } catch (reason) {
      error = reason instanceof Error ? reason.message : "Could not move the session.";
    } finally {
      pending = false;
      movingTo = undefined;
    }
  }

  onMount(() => void check());
</script>

{#if browsing}
  <DirectoryPicker open={true} onClose={() => browsing = false} onSelect={move}
    {title} actionLabel="Move session" {api} serverId={target.serverId}
    {hostLabel} initialPath={workspaceState?.initialPath} />
{:else if showsPicker}
  <MoveProjectPicker serverId={target.serverId} {destinations} initialPath={target.destinationPath} isChecking={!workspaceState} {movingTo} {error}
    {anchor} {onClose} onMove={move} onBrowse={() => { if (!pending) browsing = true; }} />
{:else}
  <Dialog.Root open={true} onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay class="fixed inset-0 z-[10008] modal-backdrop" />
      <Dialog.Content
        onOpenAutoFocus={(event) => { if (runtime.shouldSuppressFocus) event.preventDefault(); }}
        class="fixed left-1/2 top-[18vh] z-[10008] flex max-h-[min(34rem,76dvh)] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-(--solus-popover-border) bg-popover text-workspace-chrome text-popover-foreground shadow-[var(--solus-popover-shadow)]">
        <div class="flex shrink-0 flex-col gap-3 px-5 pt-5">
          <div class="flex flex-col gap-1">
            <Dialog.Title class="font-medium text-foreground">{title}</Dialog.Title>
            <Dialog.Description class="text-pretty text-(--solus-text-secondary)">
              {target.scratch ? "This session will continue in an empty folder. Its conversation stays here."
                : "The conversation stays with this session. Files stay in their current folder."}
            </Dialog.Description>
          </div>
          {#if workspaceState || pending}
            <section aria-label="Current folder" class="flex min-w-0 items-start gap-2">
              <FolderOpen size={15} class="mt-0.5 shrink-0 text-(--solus-text-tertiary)" />
              <div class="min-w-0">
                <div class="text-xs text-(--solus-text-secondary) [overflow-wrap:anywhere]">Current folder · {hostLabel}</div>
                <div class="font-mono text-[13px] leading-5 text-foreground [overflow-wrap:anywhere]">
                  {#if workspaceState}
                    {#each workspaceState.cwd.split(/(?<=[\\/])/) as part}{part}<wbr />{/each}
                  {:else}
                    <span class="text-(--solus-text-tertiary)" role="status">Checking folder…</span>
                  {/if}
                </div>
              </div>
            </section>
          {/if}
          {#if workspaceState?.busy}
            <p class="text-(--solus-text-secondary)">Wait for running and queued work to finish.</p>
          {:else if target.recovery && workspaceState && !workspaceState.missing}
            <p class="text-(--solus-text-secondary)">The workspace folder is available again.</p>
          {/if}
        </div>
        {#if error}<p class="shrink-0 px-5 pt-3 text-destructive" role="alert">{error}</p>{/if}
        <div class="flex shrink-0 flex-wrap items-center justify-end gap-2 px-5 pb-5 pt-4">
          <Button size="sm" variant="ghost" class="pointer-coarse:min-h-11" disabled={pending} onclick={onClose}>Cancel</Button>
          {#if !workspaceState || workspaceState.busy}
            <Button size="sm" variant="outline" class="pointer-coarse:min-h-11" disabled={pending} onclick={check}>Check again</Button>
          {:else if target.recovery && !workspaceState.missing}
            <!-- The folder is back, so there is nothing to move. -->
          {:else if target.scratch}
            <Button size="sm" class="pointer-coarse:min-h-11" disabled={pending} onclick={() => move(null)}>Continue</Button>
          {:else if target.recovery}
            <Button size="sm" class="pointer-coarse:min-h-11" disabled={pending} onclick={() => browsing = true}><FolderInput size={16} /> Choose folder</Button>
          {/if}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
{/if}
