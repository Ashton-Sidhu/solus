<script lang="ts">
  import type { MetricsSpan } from "@solus/contracts/observability-types";
  import { untrack } from "svelte";
  import { getWorkspaceContext } from "../../../contexts";
  import type { PaneId } from "../../../contexts/workspace/routing/location";
  import SubagentTranscript from "../../conversation/SubagentTranscript.svelte";
  import { Button } from "../../ui/button";
  import ContentSkeleton from "../../ui/ContentSkeleton.svelte";
  import { turnTranscriptStore } from "../turn-transcript.store.svelte";

  interface Props {
    root: MetricsSpan;
    serverId: string | null;
    unavailable: string | null;
    isLive: boolean;
    paneId?: PaneId;
    onOpenSession: () => void;
  }

  let { root, serverId, unavailable, isLive, paneId, onOpenSession }: Props = $props();

  const workspace = getWorkspaceContext();
  const transcript = $derived(unavailable ? null : turnTranscriptStore.transcript(root.traceId));
  const problem = $derived(
    unavailable ??
      (transcript?.status === "missing"
        ? "The host has no saved messages for this turn."
        : transcript?.status === "failed"
          ? "The messages could not be read from the host."
          : null),
  );

  function load(): void {
    if (serverId && !unavailable) void turnTranscriptStore.load(workspace, serverId, root);
  }

  $effect(() => {
    void root.traceId;
    void root.endedAt;
    void serverId;
    untrack(load);
  });

  let view = $state<ReturnType<typeof SubagentTranscript> | null>(null);

  export function openFind(): void {
    view?.openFind();
  }

  const nothingOlder = async () => {};
</script>

{#if problem}
  <div class="flex flex-1 flex-col items-center gap-3 py-16 text-insights-table text-muted-foreground" role="status">
    <p class="max-w-prose text-center text-pretty">{problem}</p>
    {#if transcript?.status === "failed"}
      <Button variant="outline" size="sm" class="rounded-full" onclick={load}>Read again</Button>
    {:else if !unavailable}
      <Button variant="outline" size="sm" class="rounded-full" onclick={onOpenSession}>Open session</Button>
    {/if}
  </div>
{:else if transcript?.status === "ready" && root.sessionId}
  <div class="flex min-h-0 flex-1 flex-col">
    {#key root.traceId}
      <SubagentTranscript
        bind:this={view}
        messages={transcript.messages}
        running={isLive}
        callId={root.traceId}
        sessionId={root.sessionId}
        serverId={serverId ?? undefined}
        projectPath={transcript.projectPath}
        {paneId}
        findLabel="Find in this turn"
        loadOlder={nothingOlder}
        loadAllOlder={nothingOlder}
      />
    {/key}
  </div>
{:else}
  <div class="mx-auto w-full max-w-184 flex-1 pt-6"><ContentSkeleton /></div>
{/if}
