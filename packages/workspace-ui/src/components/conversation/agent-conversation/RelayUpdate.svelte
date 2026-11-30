<script lang="ts">
  import type { RelaySource } from "@solus/contracts/session-exchange";
  import { getWorkspaceContext } from "../../../contexts";
  import { runHost } from "../../../contexts/workspace/run-location";
  import { openArtifact } from "../../session/artifacts/lib/artifact-open";
  import ArtifactChipRow from "./ArtifactChipRow.svelte";
  import RelayLine from "./RelayLine.svelte";
  import { ensureLinkedArtifacts, linkedArtifacts } from "./lib/linked-artifacts.svelte";
  import { turnArtifacts } from "./lib/relay";

  /**
   * The "From" line of an update in a live conversation, with what each
   * session linked during that turn under it: the chips of its agent card,
   * from the same list (docs/plans/meta-thread.md).
   */
  interface Props {
    sources: RelaySource[];
    timestamp: number;
    tabId: string;
  }
  let { sources, timestamp, tabId }: Props = $props();

  const session = getWorkspaceContext();
  const caller = $derived({
    sessionId: session.sessionFor(tabId)?.id,
    serverId: runHost(session.sessionFor(tabId)?.run),
  });
  $effect(() => {
    for (const source of sources) ensureLinkedArtifacts(source, caller);
  });
  const linked = $derived(
    sources.map((source) => ({ source, items: turnArtifacts(linkedArtifacts(source, caller), source) })),
  );

  function openAll(source: RelaySource) {
    session.router.navigate(
      { name: "artifacts", params: { sessionId: source.sessionId, serverId: source.serverId ?? caller.serverId } },
      { target: "companion" },
    );
  }
</script>

<div class="flex min-w-0 flex-col gap-1.5">
  <RelayLine {sources} {timestamp} />
  {#each linked as { source, items } (source.sessionId)}
    {#if items.length}
      <ArtifactChipRow
        {items}
        onOpen={(artifact) => openArtifact(session, artifact, source.sessionId, source.serverId ?? caller.serverId)}
        onOpenAll={() => openAll(source)}
      />
    {/if}
  {/each}
</div>
