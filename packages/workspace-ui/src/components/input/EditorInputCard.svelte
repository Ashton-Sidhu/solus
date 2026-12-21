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
  import CloudCopyBar from "../conversation/CloudCopyBar.svelte";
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
  const isStarting = $derived(!!sess && session.runHosts.isStarting(sess.id));
  const awayHostId = $derived(sess && hostState?.away && !isStarting ? runHost(sess.run) : null);
  const isHostInPane = $derived(
    !!sess && !!awayHostId && session.cloudTranscripts.showsAwayHostCard(sess, serverConnections.resolveId(awayHostId)),
  );
  const hasNoMachine = $derived(!!sess && session.cloudTranscripts.hasNoMachine(sess));
  const graceHostId = $derived(
    sess &&
      hostState &&
      !isStarting &&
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
  {#if hasNoMachine}
    <CloudCopyBar tabId={targetTabId} />
  {:else if awayHostId}
    {#if sess && sess.messages.length > 0 && session.cloudTranscripts.shows(sess.id)}
      <CloudCopyBar tabId={targetTabId} />
    {:else if !isHostInPane}
      <HostUnavailable serverId={awayHostId} variant="card" />
    {/if}
  {:else}
    {#if graceHostId}
      <HostUnavailable serverId={graceHostId} variant="whisper" />
    {:else if sess && isStarting && hostState?.readiness !== "ready"}
      <p class="flex items-center justify-center gap-2 py-1.5 text-center text-chrome-dense text-pretty text-(--solus-text-tertiary)" role="status" data-testid="machine-starting">
        <span class="activity-spinner [--activity-icon-size:0.75rem]" aria-hidden="true"></span>
        Starting {serversStore.hostFor(runHost(sess.run))?.label ?? "the machine"}. Solus sends your message when it is ready.
      </p>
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
      {#snippet leadingActions(onTakePhoto, onAttachSecret)}
        <InputToolbar
          {onTakePhoto}
        {onAttachSecret}
          {paneId}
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
