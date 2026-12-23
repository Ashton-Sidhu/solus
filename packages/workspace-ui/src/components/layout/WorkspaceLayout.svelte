<script lang="ts">
  import { getWorkspaceContext } from "../../contexts";
  import EditorInputCard from "../input/EditorInputCard.svelte";
  import VoiceModelNotice from "../input/VoiceModelNotice.svelte";
  import WorkspaceBody from "./WorkspaceBody.svelte";
  import FilePreviewHost from "../files/FilePreviewHost.svelte";

  interface Props {
    onAttachFile: (tabId?: string) => void | Promise<void>;
    onScreenshot?: ((tabId?: string) => void | Promise<void>) | null;
  }
  let { onAttachFile, onScreenshot }: Props = $props();

  const session = getWorkspaceContext();

  $effect(() => {
    const handler = () => {
      session.ui.unifiedPickerOpen = !session.ui.unifiedPickerOpen;
    };
    window.addEventListener("solus:toggle-session-picker", handler);
    return () =>
      window.removeEventListener("solus:toggle-session-picker", handler);
  });

  $effect(() => {
    const handler = (e: Event) => {
      const detail = e instanceof CustomEvent ? e.detail : undefined;
      const targetTabId =
        detail?.tabId ?? session.focusedChatTabId ?? session.activeTabId;
      session.toggleDiff(
        targetTabId,
        detail?.scope ?? { kind: "session" },
        detail?.switchScope ?? false,
      );
    };
    window.addEventListener("solus:toggle-diff-panel", handler);
    return () => window.removeEventListener("solus:toggle-diff-panel", handler);
  });
</script>

<div
  class="workspace-layout flex flex-col h-full w-full overflow-hidden"
  data-slot="workspace"
>
  <VoiceModelNotice />
  <div class="flex flex-1 min-h-0">
    <WorkspaceBody
      active
      enableProjectPanel
      {onAttachFile}
      {onScreenshot}
    >
      {#snippet inputRow()}
        {#if !session.sessionWindows.isOpen(session.tabs[session.activeTabId]?.sessionId)}
          <EditorInputCard
            active
            class="mx-auto max-w-(--solus-reading-max)"
            onAttachFile={() => onAttachFile()}
            onScreenshot={onScreenshot ? () => onScreenshot() : null}
          />
        {/if}
      {/snippet}
    </WorkspaceBody>
  </div>
</div>

<FilePreviewHost />

<style>
  .workspace-layout {
    position: relative;
    background: var(--solus-container-bg);
  }
</style>
