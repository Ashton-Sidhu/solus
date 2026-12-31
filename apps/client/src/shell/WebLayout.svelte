<script lang="ts">
  import { onMount } from "svelte";
  import { getWorkspaceContext } from "@solus/workspace-ui/contexts";
  import WebDesktopLayout from "./desktop/WebDesktopLayout.svelte";
  import SelectionContextMenu from "@solus/workspace-ui/components/conversation/SelectionContextMenu.svelte";
  import FilePreviewHost from "@solus/workspace-ui/components/files/FilePreviewHost.svelte";

  interface Props {
    onAttachFile: (tabId?: string) => void | Promise<void>;
  }
  let { onAttachFile }: Props = $props();

  const session = getWorkspaceContext();

  onMount(() => {
    const handler = () => {
      session.ui.unifiedPickerOpen = !session.ui.unifiedPickerOpen;
    };
    window.addEventListener("solus:toggle-session-picker", handler);
    return () => window.removeEventListener("solus:toggle-session-picker", handler);
  });

  onMount(() => {
    const handler = (e: Event) => {
      const detail = e instanceof CustomEvent ? e.detail : undefined;
      const sourceTabId =
        detail?.tabId ?? session.focusedChatTabId ?? session.activeTabId;
      session.toggleDiff(sourceTabId, detail?.scope ?? { kind: "session" });
    };
    window.addEventListener("solus:toggle-diff-panel", handler);
    return () => window.removeEventListener("solus:toggle-diff-panel", handler);
  });
</script>

<SelectionContextMenu />
<WebDesktopLayout {onAttachFile} />

<FilePreviewHost />
