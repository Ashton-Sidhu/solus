<script lang="ts">
  import { onMount } from "svelte";
  import { BitsConfig } from "bits-ui";
  import { PanelRight, X } from "@lucide/svelte";
  import { getWorkspaceContext } from "../../contexts";
  import type { FilePreviewRequest } from "../../lib/filePreview";
  import { Button } from "../ui/button";
  import MediaFileModal from "./MediaFileModal.svelte";
  import FilesPaneSkeleton from "./FilesPaneSkeleton.svelte";

  let { request, onclose }: { request: FilePreviewRequest; onclose: () => void } = $props();
  const workspace = getWorkspaceContext();
  let dialog = $state<HTMLDialogElement>();
  const tabId = $derived(request.tabId);
  const cwd = $derived(request.source?.cwd);
  const serverId = $derived(request.source?.serverId);
  const available = $derived(tabId && serverId && cwd && workspace.serverIdFor(tabId) === serverId);
  onMount(() => dialog?.showModal());

  function openInPane(path: string, line?: number) {
    if (!available || !tabId) return;
    workspace.openFileInFiles({ path, line }, tabId, cwd);
    onclose();
  }
</script>

{#if request.mediaKind}
  <MediaFileModal {request} {onclose} />
{:else}
  <dialog
    bind:this={dialog}
    aria-label="Preview {request.path}"
    class="no-drag m-0 size-full max-h-none max-w-none items-center justify-center overflow-hidden border-0 bg-transparent p-3 text-foreground backdrop:bg-black/35 open:flex"
    {onclose}
    onclick={(event) => { if (event.target === dialog) dialog?.close(); }}
  >
    <div class="@container/pane flex h-[88dvh] max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-xl border bg-background shadow-2xl">
      {#if dialog && available && tabId && serverId && cwd}
        <BitsConfig defaultPortalTo={dialog}>
          {#await import("./FilesPane.svelte")}
            <div class="flex justify-end p-2">{@render closeButton()}</div>
            <FilesPaneSkeleton variant="editor" />
          {:then module}
            <module.default
              {serverId}
              api={workspace.apiFor(tabId)}
              ctx={request.source?.ctx ?? workspace.ctxFor(tabId)}
              {cwd}
              positionScope={JSON.stringify([serverId, cwd, workspace.sessionFor(tabId)?.id])}
              requestedFile={request}
              isDark={workspace.settings.isDark}
              bordered={false}
              onClose={onclose}
            >
              {#snippet previewActions(path, line)}
                <Button variant="ghost" size="sm" aria-label="Open in pane" title="Open in pane" onclick={() => openInPane(path, line)}>
                  <PanelRight /><span class="@max-[38rem]/pane:hidden">Open in pane</span>
                </Button>
                {@render closeButton()}
              {/snippet}
            </module.default>
          {:catch}
            <div class="flex justify-end p-2">{@render closeButton()}</div>
            <p role="alert" class="m-auto text-sm text-muted-foreground">Could not load the file viewer. Close and try again.</p>
          {/await}
        </BitsConfig>
      {:else}
        <div class="flex justify-end p-2">{@render closeButton()}</div>
        <p role="alert" class="m-auto text-sm text-muted-foreground">The folder for this file is unavailable.</p>
      {/if}
    </div>
  </dialog>
{/if}

{#snippet closeButton()}
  <Button variant="ghost" size="icon-sm" aria-label="Close file preview" onclick={() => dialog?.close()}><X /></Button>
{/snippet}
