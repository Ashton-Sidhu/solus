<script lang="ts">
  import type { SessionWorkspaceTarget } from "../../contexts/workspace/workspace-ui.store.svelte";
  import { hostPathBaseName, sameHostPath } from "@solus/contracts/host-path";
  import { exactNameMatchesFirst } from "@solus/client-core/exact-name-match";
  import { onMount } from "svelte";
  import { Dialog } from "bits-ui";
  import { Check, Folder, FolderInput, FolderOpen, FolderPlus, Search } from "@lucide/svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import type { SessionWorkspaceState } from "@solus/contracts/session-workspace";
  import { projectsStore, hosts, getWorkspaceContext, foldersStore, runtime } from "../../contexts";
  import { isFolderMissing } from "../../contexts/projects/project-items";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import DirectoryPicker from "../pickers/DirectoryPicker.svelte";
  import { projectDestinationSearch, workspaceDestinations } from "@solus/client-core/project-destination-search";
  import { Input } from "../ui/input";
  import { Button } from "../ui/button";

  let { target, onClose }: {
    target: SessionWorkspaceTarget;
    onClose: () => void;
  } = $props();

  const workspace = getWorkspaceContext();
  const host = $derived(hosts.get(target.serverId));
  const api = $derived(serverConnections.apiFor(target.serverId));
  const hostLabel = $derived(host.name ?? "Session host");
  const title = $derived(target.scratch ? "Continue without project" : target.recovery ? "Choose a replacement folder" : "Move to project");
  let workspaceState = $state<SessionWorkspaceState | null>(null);
  let error = $state("");
  let pending = $state(false);
  let browsing = $state(false);

  let query = $state("");
  let selectedPath = $derived(target.destinationPath);
  const destinations = $derived(workspaceState && !target.recovery && !target.scratch
    ? workspaceDestinations(
      projectsStore.items.filter((item) => !isFolderMissing(item)),
      projectsStore.hosts.find((entry) => entry.serverId === target.serverId)?.hostId ?? undefined,
      foldersStore.projectsFor(target.serverId),
      workspaceState.cwd,
      target.destinationPath,
    ) : []);
  const matches = $derived(projectDestinationSearch(query));
  const results = $derived(exactNameMatchesFirst(destinations.filter(({ name, path }) => matches(name, path)), query, ({ name, path }) => [name, hostPathBaseName(path)]));
  const selected = $derived(results.find(({ path }) => selectedPath && sameHostPath(path, selectedPath)));

  let destinationList = $state<HTMLElement | null>(null);

  useScope("modal-dialog", { exclusive: true, pre: true });

  function enterDestinations(event: KeyboardEvent) {
    if (event.key !== "ArrowDown" || results.length === 0) return;
    event.preventDefault();
    const path = (selected ?? results[0]).path;
    selectedPath = path;
    destinationList?.querySelector<HTMLInputElement>(`input[value="${CSS.escape(path)}"]`)?.focus();
  }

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

  onMount(() => {
    void check();
    if (!target.scratch && !target.recovery) {
      void foldersStore.loadProjectsFor(target.serverId, api);
      return projectsStore.watch();
    }
  });
</script>

{#if browsing}
  <DirectoryPicker open={true} onClose={() => browsing = false} onSelect={move}
    {title} actionLabel="Move session" {api} serverId={target.serverId}
    {hostLabel} initialPath={workspaceState?.initialPath} />
{:else}
  <Dialog.Root open={true} onOpenChange={(open) => { if (!open && !pending) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay class="fixed inset-0 z-[10008] modal-backdrop" />
      <Dialog.Content class="fixed left-1/2 top-[18vh] z-[10008] flex max-h-[min(38rem,80dvh)] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-(--solus-popover-border) bg-popover text-workspace-chrome text-popover-foreground shadow-[var(--solus-popover-shadow)]">
        <form class="flex min-h-0 flex-1 flex-col" onsubmit={(event) => { event.preventDefault(); if (selected && !pending) void move(selected.path); }}>
          <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pt-5">
            <div class="flex shrink-0 flex-col gap-1">
              <Dialog.Title class="font-medium text-foreground">{title}</Dialog.Title>
              <Dialog.Description class="text-pretty text-(--solus-text-secondary)">
                {target.scratch ? "This session will continue in an empty folder. Its conversation stays here."
                  : "The conversation stays with this session. Files stay in their current folder."}
              </Dialog.Description>
            </div>
            {#if workspaceState}
              <section aria-label="Current folder" class="flex min-w-0 shrink-0 items-start gap-2 px-2.5">
                <FolderOpen size={15} class="mt-0.5 shrink-0 text-(--solus-text-tertiary)" />
                <div class="min-w-0">
                  <div class="text-xs text-(--solus-text-secondary) [overflow-wrap:anywhere]">Current folder · {hostLabel}</div>
                  <div class="font-mono text-[13px] leading-5 text-foreground [overflow-wrap:anywhere]">{#each workspaceState.cwd.split(/(?<=[\\/])/) as part}{part}<wbr />{/each}</div>
                </div>
              </section>
              {#if workspaceState.busy}
                <p class="shrink-0 text-(--solus-text-secondary)">Wait for running and queued work to finish.</p>
              {:else if target.recovery && !workspaceState.missing}
                <p class="shrink-0 text-(--solus-text-secondary)">The workspace folder is available again.</p>
              {:else if !target.recovery && !target.scratch}
                <div class="flex min-h-0 flex-1 flex-col gap-2">
                  <div class="flex h-8 shrink-0 items-center gap-2 rounded-lg bg-[var(--wash-2)] px-2.5 transition-[background-color] duration-100 focus-within:bg-[var(--wash-3)] pointer-coarse:h-11">
                    <Search size={14} class="shrink-0 text-(--solus-text-tertiary)" />
                    <Input type="search" bare bind:value={query} aria-label="Search projects by name or folder path"
                      aria-controls="move-destinations" class="min-w-0 flex-1 text-[0.8125rem] text-foreground [&::-webkit-search-cancel-button]:hidden"
                      placeholder="Search projects or folder paths" spellcheck={false} autocomplete="off"
                      autofocus={!runtime.shouldSuppressFocus} onkeydown={enterDestinations} />
                  </div>
                  <div id="move-destinations" bind:this={destinationList} role="radiogroup" aria-label="Destination project"
                    class="min-h-11 overflow-y-auto rounded-lg border border-(--solus-tool-border)">
                    {#each results as destination (destination.path)}
                      <label class="relative flex min-w-0 cursor-pointer items-center gap-2.5 px-3 py-2 not-last:border-b not-last:border-(--solus-tool-border) hover:bg-[var(--wash-2)] has-checked:bg-[var(--wash-3)] has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-(--solus-accent) has-disabled:cursor-not-allowed has-disabled:opacity-60 pointer-coarse:py-2.5">
                        <input type="radio" class="sr-only" name="move-destination" value={destination.path} checked={selected === destination} onchange={() => selectedPath = destination.path} disabled={pending} />
                        <Folder size={16} class="shrink-0 text-(--solus-text-tertiary)" />
                        <span class="min-w-0 flex-1">
                          <span class="block truncate text-foreground">{destination.name}</span>
                          <span class="block truncate font-mono text-xs text-(--solus-text-tertiary)" title={destination.path}>{destination.path}</span>
                        </span>
                        {#if selected === destination}<Check size={16} class="shrink-0 text-primary" />{/if}
                      </label>
                    {:else}
                      <p class="px-3 py-3 text-xs text-(--solus-text-tertiary)" role="status">
                        {foldersStore.projectsLoadingFor(target.serverId) || projectsStore.isLoading ? "Loading projects…" : query ? "No matching projects" : "No other projects on this host"}
                      </p>
                    {/each}
                  </div>
                  <div class="-ml-2 flex shrink-0 flex-wrap items-center gap-1">
                    <Button size="sm" variant="ghost" class="text-(--solus-text-secondary) pointer-coarse:min-h-11" disabled={pending} onclick={() => browsing = true}>
                      <FolderInput size={16} /> Choose folder…
                    </Button>
                    <Button size="sm" variant="ghost" class="text-(--solus-text-secondary) pointer-coarse:min-h-11" disabled={pending} onclick={() => move(null)}>
                      <FolderPlus size={16} /> Continue without project
                    </Button>
                  </div>
                </div>
              {/if}
            {:else if pending}
              <p class="shrink-0 text-(--solus-text-secondary)" role="status">Checking folder…</p>
            {/if}
            {#if error}<p class="shrink-0 text-destructive" role="alert">{error}</p>{/if}
          </div>
          <div class="flex shrink-0 flex-wrap items-center justify-end gap-2 px-5 pb-5 pt-4">
            <Button size="sm" variant="ghost" class="pointer-coarse:min-h-11" disabled={pending} onclick={close}>Cancel</Button>
            {#if !workspaceState || workspaceState.busy}
              <Button size="sm" variant="outline" class="pointer-coarse:min-h-11" disabled={pending} onclick={check}>Check again</Button>
            {:else if !target.recovery || workspaceState.missing}
              {#if target.scratch}
                <Button size="sm" class="pointer-coarse:min-h-11" disabled={pending} onclick={() => move(null)}>Continue</Button>
              {:else if target.recovery}
                <Button size="sm" class="pointer-coarse:min-h-11" disabled={pending} onclick={() => browsing = true}><FolderInput size={16} /> Choose folder</Button>
              {:else}
                <Button type="submit" size="sm" class="min-w-0 max-w-full pointer-coarse:min-h-11" disabled={pending || !selected}>
                  <span class="truncate">{selected ? `Move to ${selected.name}` : "Move session"}</span>
                </Button>
              {/if}
            {/if}
          </div>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
{/if}
