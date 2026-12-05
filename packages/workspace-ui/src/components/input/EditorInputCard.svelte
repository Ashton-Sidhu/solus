<script lang="ts">
  import type { Snippet } from "svelte";
  import { cn } from "../../lib/utils";
  import { getWorkspaceContext } from "../../contexts";
  import { hasSessionStarted } from "../../lib/sessionUtils";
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

  let focused = $state(false);
</script>

<div class={cn("flex flex-col", className)}>
  {#if awayHostId}
    {#if !isHostInPane}<HostUnavailable serverId={awayHostId} variant="card" />{/if}
  {:else}
    {#if graceHostId}
      <HostUnavailable serverId={graceHostId} variant="whisper" />
    {/if}
  <div
    data-slot="composer"
    data-composer-surface
    data-session-drop-area
    class={cn(
      // The `composer` container. The toolbar row's disclosure ladder measures
      // this card, so it narrows identically whether the cause is a phone, a
      // laptop, or a companion pane opening beside it. During the fold, the bar
      // tweens this card out of flow while the root holds its final height.
      "@container/composer overflow-hidden rounded-2xl bg-(--solus-input-pill-bg) px-3 pb-3 transition-[box-shadow] duration-[180ms] has-[[data-session-drop-target]]:outline-1 has-[[data-session-drop-target]]:outline-dashed has-[[data-session-drop-target]]:outline-primary/50",
      focused
        ? "shadow-[shadow:0_0_0_0.0625rem_color-mix(in_oklch,var(--solus-accent)_34%,transparent),0_0_0_0.25rem_color-mix(in_oklch,var(--solus-accent)_9%,transparent)]"
        : "shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border)]",
      // An open stash tray sits just before the card: the card keeps its
      // resting hairline then, the same line the tray has.
      "[[data-composer-stash-drawer]+&]:shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border)]",
    )}
    onfocusin={() => (focused = true)}
    onfocusout={() => (focused = false)}
  >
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
  </div>
  {#if !started}
    <InputBarFooter {active} sourceId={tabId} {paneId} />
  {:else if targetTabId}
    <RunHostNote tabId={targetTabId} />
  {/if}
  {/if}
</div>
