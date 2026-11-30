<script lang="ts">
  import type { RelaySource } from "@solus/contracts/session-exchange";
  import { getWorkspaceContext } from "../../../contexts";
  import { runHost } from "../../../contexts/workspace/run-location";
  import { openArtifact } from "../../session/artifacts/lib/artifact-open";
  import ArtifactChipRow from "./ArtifactChipRow.svelte";
  import { ensureLinkedArtifacts, linkedArtifacts } from "./lib/linked-artifacts.svelte";
  import { turnArtifacts } from "./lib/relay";

  /**
   * What a session linked during the turn its update is about, as the chips
   * of its agent card, from the same list (docs/plans/meta-thread.md). Shown
   * on the session's message in the parent; nothing while it linked nothing.
   */
  interface Props {
    source: RelaySource;
    tabId: string;
  }
  let { source, tabId }: Props = $props();

  const session = getWorkspaceContext();
  const caller = $derived({
    sessionId: session.sessionFor(tabId)?.id,
    serverId: runHost(session.sessionFor(tabId)?.run),
  });
  $effect(() => ensureLinkedArtifacts(source, caller));
  const items = $derived(turnArtifacts(linkedArtifacts(source, caller), source));
  const serverId = $derived(source.serverId ?? caller.serverId);
</script>

{#if items.length}
  <ArtifactChipRow
    {items}
    onOpen={(artifact) => openArtifact(session, artifact, source.sessionId, serverId)}
    onOpenAll={() => session.router.navigate({ name: "artifacts", params: { sessionId: source.sessionId, serverId } }, { target: "companion" })}
  />
{/if}
