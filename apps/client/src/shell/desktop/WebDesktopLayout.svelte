<script lang="ts">
  import EditorInputCard from "@solus/workspace-ui/components/input/EditorInputCard.svelte";
  import VoiceModelNotice from "@solus/workspace-ui/components/input/VoiceModelNotice.svelte";
  import WorkspaceBody from "@solus/workspace-ui/components/layout/WorkspaceBody.svelte";

  interface Props {
    onAttachFile: (tabId?: string) => void | Promise<void>;
    readOnlyReason?: string | null;
  }
  let { onAttachFile, readOnlyReason = null }: Props = $props();
</script>

<div class="web-frame">
  <div class="workspace" data-solus-ui>
    <VoiceModelNotice />
    <WorkspaceBody
      active
      enableProjectPanel
      {onAttachFile}
    >
    {#snippet inputRow()}
      <EditorInputCard
        active
        class="mx-auto max-w-(--solus-reading-max)"
        onAttachFile={() => onAttachFile()}
        {readOnlyReason}
      />
    {/snippet}
    </WorkspaceBody>
  </div>
</div>

<style>
  .web-frame {
    height: 100%;
    width: 100%;
    background: var(--solus-container-bg);
  }

  .workspace {
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
    overflow: hidden;
    background: var(--solus-container-bg);
    contain: layout paint;
  }

  .workspace :global(.conversation-selectable) {
    padding-inline: 1.25rem;
  }

  .workspace :global(.sidebar-header-desktop) {
    padding-bottom: 0.625rem;
  }

</style>
