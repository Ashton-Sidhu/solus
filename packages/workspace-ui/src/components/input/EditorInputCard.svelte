<script lang="ts">
  import type { Snippet } from "svelte";
  import { cn } from "../../lib/utils";
  import { getWorkspaceContext } from "../../contexts";
  import { hasSessionStarted } from "../../lib/sessionUtils";
  import ComposerCard from "./ComposerCard.svelte";
  import InputBar from "./InputBar.svelte";
  import InputBarFooter from "./InputBarFooter.svelte";
  import RunHostNote from "./RunHostNote.svelte";
  import InputToolbar from "./InputToolbar.svelte";
  import { sessionComposerMode, VIEW_ONLY_REASON } from "../../contexts/sharing/resource-roles";
  import { checkoutPlace, runHost, isChatRun } from "../../contexts/workspace/run-location";
  import { serversStore } from "../../contexts/connections/servers.store.svelte";
  import HostUnavailable from "../conversation/HostUnavailable.svelte";
  import { isWaitingForHost } from "@solus/client-core/host-readiness";
  import { LOCAL_SERVER_ID } from "@solus/client-core/known-host";
  import { serverConnections } from "@solus/client-core/server-connections";

  interface Props {
    active: boolean;
    class?: string;
    tabId?: string;
    paneId?: string;
    onAttachFile: () => void | Promise<void>;
    onScreenshot?: (() => void | Promise<void>) | null;
    trailingActions?: Snippet;
    readOnlyReason?: string | null;
  }

  let {
    active,
    class: className,
    tabId,
    paneId,
    onAttachFile,
    onScreenshot,
    trailingActions,
    readOnlyReason = null,
  }: Props = $props();

  const session = getWorkspaceContext();
  const targetTabId = $derived(tabId ?? session.activeTabId);
  const sess = $derived(session.sessionFor(targetTabId));
  const started = $derived(hasSessionStarted(sess));
  const composerMode = $derived(sess ? sessionComposerMode(runHost(sess.run), sess.id) : "prompt");
  let prompt = $derived(session.inputFor(targetTabId));
  const hostState = $derived(sess ? serversStore.readinessFor(runHost(sess.run)) : null);
  const awayHostId = $derived(sess && hostState?.away ? runHost(sess.run) : null);
  const isHostInPane = $derived(
    !!sess && !!awayHostId && session.cloudTranscripts.showsAwayHostCard(sess, serverConnections.resolveId(awayHostId)),
  );
  const graceHostId = $derived(
    sess &&
      hostState &&
      !hostState.away &&
      isWaitingForHost(hostState.readiness) &&
      runHost(sess.run) !== LOCAL_SERVER_ID &&
      runHost(sess.run) !== serversStore.windowHostId
      ? runHost(sess.run)
      : null,
  );
  const effectiveReadOnlyReason = $derived(
    readOnlyReason ??
      (graceHostId && !hostState?.waitState ? "Waiting for the host to reconnect…" : null) ??
      (composerMode === "view" ? VIEW_ONLY_REASON : null),
  );

  const isPrimary = $derived(
    tabId === undefined && session.router.destination.name !== "draft",
  );
</script>

<div class={cn("flex flex-col", className)}>
  {#if awayHostId}
    {#if !isHostInPane}<HostUnavailable serverId={awayHostId} variant="card" />{/if}
  {:else}
    {#if graceHostId}
      <HostUnavailable serverId={graceHostId} variant="whisper" />
    {/if}
  <ComposerCard>
    <InputBar
      {active}
      spacious
      maxHeight={260}
      sessionId={sess?.id ?? null}
      tabId={targetTabId}
      {isPrimary}
      {paneId}
      run={sess?.run}
      readOnlyReason={effectiveReadOnlyReason}
      bind:prompt
    >
      {#snippet leadingActions()}
        <InputToolbar
          {active}
          spacious
          showDestination={false}
          tabId={targetTabId}
          {isPrimary}
          readOnly={!!effectiveReadOnlyReason}
          suggestsOnly={composerMode === "suggest"}
          {onAttachFile}
          {onScreenshot}
          {trailingActions}
          chatSourceId={!started && isChatRun(sess?.run) ? targetTabId : null}
        />
      {/snippet}
    </InputBar>
  </ComposerCard>
  {#if !started}
    <InputBarFooter {active} sourceId={tabId} {paneId} />
  {:else if targetTabId}
    <RunHostNote tabId={targetTabId} />
  {/if}
  {/if}
</div>
