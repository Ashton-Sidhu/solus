<script lang="ts">
  import { getWorkspaceContext } from "../../contexts";

  const session = getWorkspaceContext();
  const prompt = $derived(session.ui.linkPrompt);
  const close = () => (session.ui.linkPrompt = null);
</script>

{#if prompt?.kind === "session-task" && session.tabs[prompt.tabId]}
  {@const tabId = prompt.tabId}
  {#await import("./LinkSessionTaskDialog.svelte") then { default: LinkSessionTaskDialog }}
    <LinkSessionTaskDialog {tabId} onClose={close} />
  {/await}
{/if}
{#if prompt?.kind === "session-pr"}
  {@const { serverId, sessionId } = prompt}
  {#await import("./LinkSessionPrDialog.svelte") then { default: LinkSessionPrDialog }}
    <LinkSessionPrDialog {serverId} {sessionId} onClose={close} />
  {/await}
{/if}
{#if prompt?.kind === "task-session"}
  {@const taskId = prompt.taskId}
  {#await import("./LinkTaskSessionDialog.svelte") then { default: LinkTaskSessionDialog }}
    <LinkTaskSessionDialog {taskId} onClose={close} />
  {/await}
{/if}
