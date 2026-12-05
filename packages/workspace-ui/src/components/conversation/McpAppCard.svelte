<script lang="ts">
  import { untrack } from "svelte";
  import { mcpAppLiveFor } from "@solus/client-core/mcp-app-live";
  import { mcpAppsFor, type McpAppRead } from "@solus/client-core/mcp-app-store";
  import type { McpAppReference } from "@solus/contracts/mcp-apps";
  import { getSurfaceContext, getWorkspaceContext } from "../../contexts";
  import { nearViewport } from "../../lib/near-viewport";
  import { conversationViewStates } from "./lib/conversation-view-state.svelte";
  import McpAppFrame from "./McpAppFrame.svelte";
  import { Button } from "../ui/button";

  interface Props {
    activityId: string;
    app: McpAppReference;
    sessionId: string;
    tabId: string;
    onSend: (text: string) => boolean;
  }

  let { activityId, app, sessionId, tabId, onSend }: Props = $props();

  const surface = getSurfaceContext();
  const workspace = getWorkspaceContext();
  const api = $derived(surface.apiForSession(sessionId));
  const store = $derived(mcpAppsFor(api));
  const request = $derived({ sessionId, activityId });
  const mcpApps = $derived(conversationViewStates(workspace).forTab(tabId).mcpApps);
  const view = $derived(mcpApps.view(activityId));
  let isNear = $state(false);
  let isHeldLive = $state(false);
  let value = $state<McpAppRead>({ phase: "idle" });

  $effect(() => {
    const live = mcpAppLiveFor(api);
    const toolUseId = app.toolUseId;
    if (!toolUseId) return;
    const update = () => {
      isHeldLive = live.isHeld(sessionId, toolUseId);
      if (isHeldLive) live.handOver(sessionId, toolUseId, activityId);
      else untrack(() => mcpApps.adopt(toolUseId, activityId));
    };
    update();
    return live.subscribe(update);
  });

  $effect(() => {
    if (view.isClosed || isHeldLive) {
      value = { phase: "idle" };
      return;
    }
    if (!isNear) return;
    const source = store;
    const input = request;
    const read = () => { value = source.read(input); };
    const unsubscribe = source.subscribe(input, read);
    read();
    void source.load(input);
    return unsubscribe;
  });
</script>

<div use:nearViewport={() => (isNear = true)}>
  {#if isHeldLive}
  {:else if view.isClosed}
    <div class="my-2 flex min-h-11 items-center gap-2 text-workspace-chrome text-muted-foreground">
      <span class="min-w-0 flex-1 truncate">The {app.title} app was closed</span>
      <Button variant="ghost" size="sm" class="shrink-0 text-workspace-chrome pointer-coarse:min-h-11" onclick={() => view.show()}>Show app</Button>
    </div>
  {:else if value.phase === "ready"}
    <McpAppFrame
      snapshot={value.snapshot}
      {api}
      {request}
      title={app.title}
      {onSend}
      {view}
    />
  {:else if value.phase === "error"}
    <div class="my-2 flex min-h-28 flex-col items-center justify-center gap-2 text-workspace-chrome text-muted-foreground" role="alert">
      <span>{value.message}</span>
      <Button variant="ghost" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" onclick={() => void store.load(request)}>Try again</Button>
    </div>
  {:else}
    <div class="my-2 flex min-h-28 items-center justify-center text-workspace-chrome text-muted-foreground" role="status">Loading app…</div>
  {/if}
</div>
