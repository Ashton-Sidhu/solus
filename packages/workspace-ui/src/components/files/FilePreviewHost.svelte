<script lang="ts">
  import { onMount } from "svelte";
  import { getWorkspaceContext } from "../../contexts";
  import { runHost, workingPlace } from "../../contexts/workspace/run-location";
  import { FILE_PREVIEW_EVENT, filePreviewMediaKind, type FilePreviewRequest } from "../../lib/filePreview";
  import { getOwnerWindow } from "../../lib/owner-window";
  import FilePreviewModal from "./FilePreviewModal.svelte";

  let { tabId }: { tabId?: string | null } = $props();
  const workspace = getWorkspaceContext();
  const owner = getOwnerWindow();
  let request = $state.raw<FilePreviewRequest | null>(null);

  export function close() {
    request = null;
  }

  export function isOpen() {
    return !!request;
  }

  function preview(event: Event) {
    const file: FilePreviewRequest | undefined = event instanceof CustomEvent ? event.detail : undefined;
    if (!file?.path) return;
    const source = tabId ?? file.tabId ?? workspace.focusedChatTabId ?? workspace.activeTabId;
    const mediaKind = file.mediaKind ?? filePreviewMediaKind(file.path);
    if (!mediaKind && !file.dialog) {
      workspace.openFileInFiles(file, source, file.source?.cwd);
      return;
    }
    const run = workspace.sessionFor(source)?.run;
    request = {
      ...file, tabId: source, mediaKind: mediaKind ?? undefined,
      source: {
        ...file.source,
        serverId: file.source?.serverId ?? runHost(run),
        cwd: file.source?.cwd ?? workingPlace(run)?.path,
        ctx: file.source?.ctx ?? workspace.ctxFor(source),
      },
    };
  }

  onMount(() => {
    owner.addEventListener(FILE_PREVIEW_EVENT, preview);
    return () => owner.removeEventListener(FILE_PREVIEW_EVENT, preview);
  });
</script>

{#if request}
  {#key request}
    <FilePreviewModal {request} onclose={close} />
  {/key}
{/if}
