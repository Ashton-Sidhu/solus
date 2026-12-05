<script lang="ts">
  import { FolderPlus as FolderPlusIcon, Link as LinkIcon } from "@lucide/svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import type { CodebaseFolderScan, CodebaseRoot } from "@solus/contracts/codebases";
  import type { ProjectRepository } from "@solus/contracts/shared-projects";
  import { repositoryFromUrl } from "../../contexts/project-list";
  import DirectoryPicker from "../pickers/DirectoryPicker.svelte";
  import { RootPickerState } from "../codebases/lib/root-picker.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";

  interface Props {
    hostId: string | null;
    existingRoots: () => readonly CodebaseRoot[];
    codebaseId?: string | null;
    disabled?: boolean;
    onAddFolder: (serverId: string, scan: CodebaseFolderScan) => Promise<void> | void;
    onAddRepository: (repository: ProjectRepository) => Promise<void> | void;
  }
  let { hostId, existingRoots, codebaseId = null, disabled = false, onAddFolder, onAddRepository }: Props = $props();

  const picker = new RootPickerState(() => existingRoots(), () => codebaseId);
  let isBrowsing = $state(false);
  let isPasting = $state(false);
  let url = $state("");
  let problem = $state<string | null>(null);
  let addButton = $state<HTMLElement | null>(null);
  const host = $derived(picker.host);

  function browse() {
    problem = null;
    if (hostId) picker.chooseHost(hostId);
    picker.clear();
    isBrowsing = true;
  }

  async function choose(path: string) {
    isBrowsing = false;
    await picker.scanFolder(path);
    const scan = picker.scan;
    const chosenHost = picker.host;
    if (!scan || !chosenHost || picker.problemText) {
      problem = picker.problemText;
      addButton?.focus();
      return;
    }
    await onAddFolder(chosenHost.serverId, scan);
    picker.clear();
    addButton?.focus();
  }

  async function addUrl() {
    const repository = repositoryFromUrl(url);
    if (!repository) {
      problem = "This is not a Git URL. Paste a URL such as https://github.com/acme/api.";
      return;
    }
    problem = null;
    url = "";
    isPasting = false;
    await onAddRepository(repository);
  }

  function leaveUrl(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    isPasting = false;
    url = "";
    problem = null;
  }
</script>

<div class="flex flex-col gap-2">
  <div class="flex flex-wrap items-center gap-1">
    <Button bind:ref={addButton} variant="ghost" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" disabled={disabled || !host} onclick={browse}>
      <FolderPlusIcon size={16} aria-hidden="true" />
      Add a folder
    </Button>
    <Button variant="ghost" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" {disabled} onclick={() => { isPasting = true; problem = null; }}>
      <LinkIcon size={16} aria-hidden="true" />
      Paste a Git URL
    </Button>
    {#if picker.isScanning}
      <span class="text-chrome-dense text-muted-foreground" role="status">Reading the folder…</span>
    {/if}
  </div>
  {#if isPasting}
    <Input
      bind:value={url}
      autofocus
      class="h-8 text-workspace-chrome"
      placeholder="https://github.com/acme/api"
      aria-label="Git URL"
      submitOn="enter"
      onSubmit={() => void addUrl()}
      onkeydown={leaveUrl}
    />
  {/if}
  {#if problem}
    <p class="m-0 text-chrome-dense text-destructive" role="alert">{problem}</p>
  {:else if !host}
    <p class="m-0 text-chrome-dense text-muted-foreground">Connect this computer to add a folder from it.</p>
  {/if}
</div>

{#if host}
  {#key host.serverId}
    <DirectoryPicker
      bind:open={isBrowsing}
      onClose={() => { isBrowsing = false; addButton?.focus(); }}
      onSelect={(path) => void choose(path)}
      title="Choose a folder for the project"
      actionLabel="Use this folder"
      api={serverConnections.apiFor(host.serverId)}
      serverId={host.serverId}
      hostLabel={host.label}
    />
  {/key}
{/if}
