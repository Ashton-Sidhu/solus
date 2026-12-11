<script lang="ts">
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";
  import { paneActions } from "../ui/lib/pane-actions.svelte";
  import PaneChrome from "../ui/PaneChrome.svelte";
  import ConversationPaneSkeleton from "./ConversationPaneSkeleton.svelte";

  let { params, paneId }: RouteSurfaceProps<"subagent"> = $props();

  const pane = paneActions(() => paneId);
</script>

{#await import("./SubagentPane.svelte")}
  <ConversationPaneSkeleton />
{:then subagentModule}
  {@const SubagentPane = subagentModule.default}
  {#key params.toolId ?? params.messageId}
    <SubagentPane sessionId={params.sessionId} serverId={params.serverId} messageId={params.messageId} requestedToolId={params.toolId} {paneId} />
  {/key}
{/await}
<PaneChrome
  onClose={pane.close}
  onToggleMaximize={pane.toggleMaximize}
  maximized={pane.maximized}
  closeLabel="Close sub-agent panel"
/>
