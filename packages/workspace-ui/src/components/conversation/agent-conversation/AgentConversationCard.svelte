<script lang="ts">
  import {
    Ellipsis as EllipsisIcon,
    PanelRight as PanelRightIcon,
  } from "@lucide/svelte";
  import { mergeProps } from "bits-ui";
  import * as Popover from "../../ui/popover";
  import { requestInputFocus } from "../../../lib/inputFocus";
  import { copyText, toasts } from "../../../lib/toasts";
  import AgentLinkRow from "../AgentLinkRow.svelte";
  import { agentExecutionElapsedMs, agentMarkShowsElapsed } from "../lib/agent-link";
  import TranscriptCardAction from "../TranscriptCardAction.svelte";
  import type { AgentConversationRef } from "@solus/contracts/types";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { getWorkspaceContext } from "../../../contexts";
  import { agentLabel } from "../../../lib/agentAvailability";
  import {
    agentAccent,
    agentConversationCardState,
    agentConversationLink,
    agentConversationTitle,
    canStopAgentConversation,
    cardTaskId,
    formatAgentConversationDuration,
    hostLabelFor,
    isPendingAgent,
    openAgentSession,
    pendingRequest,
    provenanceLine,
  } from "./lib/agent-conversation";
  import { isAskedBelow } from "./lib/relay-entry";
  import { agentConversationMeta } from "./agent-conversation-meta.store.svelte";
  import AgentRequestCard from "./AgentRequestCard.svelte";
  import SeatNeededNotice from "../../seats/SeatNeededNotice.svelte";
  import ArtifactChipRow from "./ArtifactChipRow.svelte";
  import { ensureLinkedArtifacts, linkedArtifacts } from "./lib/linked-artifacts.svelte";
  import { openArtifact } from "../../session/artifacts/lib/artifact-open";
  import { liveActivityClock } from "../../../lib/shared-clock";
  import { conversationIsVisible } from "../lib/conversation-visibility";
  import { runHost } from "../../../contexts/workspace/run-location";

  /**
   * This session's conversation with one other agent's session — one card per
   * exchange per turn, never one per message. The other agent gets its provider
   * mark and colour; you get neither, which is the single rule that answers "which agent
   * is which". Host, worktree, model and session id never render here: they live
   * behind Open session and the ⋯ menu.
   */
  interface Props {
    ref: AgentConversationRef;
    tabId: string;
    skipMotion?: boolean;
    /** Colour is assigned by dispatch order within the turn, not by vendor. */
    accentIndex?: number;
    /** A row of a group card, which draws the surface around all its rows. */
    grouped?: boolean;
    /** The id of the card's row in the transcript. */
    cardId?: string;
  }
  let { ref, tabId, skipMotion = false, accentIndex = 0, grouped = false, cardId }: Props = $props();

  const session = getWorkspaceContext();

  // The caller's tab routes RPCs to the caller's host. A session started on
  // another host is read and opened there; any other on the caller's host.
  const api = $derived(session.apiFor(tabId));
  const serverId = $derived(ref.serverId ?? runHost(session.sessionFor(tabId)?.run));
  const sessionApi = $derived(ref.serverId ? serverConnections.apiFor(ref.serverId) : api);

  /** The session's provider has not started yet (or never did) —
   *  nothing to open, prompt, or track. */
  const neverStarted = $derived(isPendingAgent(ref));

  $effect(() => {
    if (neverStarted) return;
    return agentConversationMeta.retain(ref.sessionId, sessionApi, serverId);
  });

  const meta = $derived(agentConversationMeta.metaFor(ref.sessionId));

  // What the session linked: its pull requests, works, files, and automations.
  const caller = $derived({
    sessionId: session.sessionFor(tabId)?.id,
    serverId: runHost(session.sessionFor(tabId)?.run),
  });
  $effect(() => {
    if (!neverStarted) ensureLinkedArtifacts(ref, caller);
  });
  const linked = $derived(neverStarted ? [] : linkedArtifacts(ref, caller));
  let now = $state(Date.now());
  const cardState = $derived(agentConversationCardState(ref));
  const execution = $derived(session.sessions.executionFor(serverId, ref.sessionId));
  const canStop = $derived(canStopAgentConversation(execution));
  const link = $derived(agentConversationLink(ref, execution,
    serverId && execution?.current?.phase === "running" ? session.sessions.activityFor(serverId, ref.sessionId) : null,
  ));
  const live = $derived(link.standing === "live");
  // Reloaded transcripts default the provider; the index knows the truth.
  const provider = $derived(meta?.provider ?? ref.provider);
  const agentName = $derived(agentLabel(provider));
  const title = $derived(agentConversationTitle(ref, meta));
  const provenance = $derived(
    provenanceLine(ref, meta, hostLabelFor(serverId)),
  );

  const onScreen = conversationIsVisible();
  $effect(() => {
    if (!execution?.current || !agentMarkShowsElapsed(link.mark) || !onScreen()) return;
    return liveActivityClock.subscribe((value) => { now = value; });
  });

  const elapsedMs = $derived(agentExecutionElapsedMs(execution, now));
  const elapsed = $derived(elapsedMs !== null && elapsedMs > 0 ? formatAgentConversationDuration(elapsedMs) : "");
  // What the other agent's turn waits on a person for; answered right here,
  // until this conversation's reply about it shows the same controls below it.
  const pending = $derived(cardState === "waiting" ? pendingRequest(ref) : null);
  const request = $derived(pending && !isAskedBelow(cardId, session.sessionFor(tabId)?.messages ?? []) ? pending : null);
  const taskId = $derived(cardTaskId(ref));

  function open(options: { split?: boolean; background?: boolean } = {}) {
    void openAgentSession(
      ref,
      provider,
      serverId,
      caller.sessionId,
      {
        resume: (resumed, opts) => session.opening.resumeSession(resumed, opts),
        openInSplit: (openedTabId) => session.openTabAsSurface(openedTabId),
      },
      options,
    );
  }

  function openAllLinked() {
    session.router.navigate(
      { name: "artifacts", params: { sessionId: ref.sessionId, serverId } },
      { target: "companion" },
    );
  }

  function stop() {
    if (canStop) void sessionApi.stopSession(ref.sessionId);
  }

  let menuOpen = $state(false);

  async function copySessionId() {
    menuOpen = false;
    await copyText(ref.sessionId);
    toasts.success("Session ID copied");
  }

  function handleMenuCloseAutoFocus(event: Event) {
    event.preventDefault();
    requestInputFocus();
  }
</script>

<!-- Colour is identity for the other agent while the exchange is live; the
     request block below reads the same variable. -->
<div
  class={grouped ? "" : `py-1 ${skipMotion ? "" : "animate-msg-in-side"}`}
  style:--agent-accent={live ? agentAccent(accentIndex) : "var(--muted-foreground)"}
>
  <!-- The transcript card's surface: its fill, radius, and quiet ring. -->
  <div
    class={grouped ? "" : "rounded-(--tx-card-radius) bg-(--solus-tx-card-bg) p-1 shadow-[shadow:var(--solus-tx-quiet-shadow)]"}
  >
    <AgentLinkRow
      {provider}
      {link}
      {title}
      detail={link.detail}
      {elapsed}
      hint={provenance || undefined}
      ariaLabel="Open {agentName} session: {title}"
      data-testid="agent-conversation-card"
      data-state={link.standing}
      onOpen={neverStarted ? undefined : () => open()}
      onOpenSecondary={neverStarted ? undefined : () => open({ split: true })}
      trailing={neverStarted ? undefined : rowActions}
      below={linked.length > 0 ? linkedChips : undefined}
    />
    <!-- The header is the whole summary; the dialogue is read in the agent's own
         session. A body appears only when the other agent waits on a person here. -->
    {#if request}
      <!-- Align the request with the agent row's title. -->
      <!-- A click in the answer must not open the session. -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="cursor-auto pt-1 pr-2 pb-1 pl-8 text-transcript-meta"
        onclick={(e) => e.stopPropagation()}
      >
        <AgentRequestCard {ref} {request} {tabId} />
      </div>
    {/if}
    <!-- A session that failed can have failed for lack of a sign-in to its
         provider. The notice shows only when the host says that the sign-in is
         missing, and the person connects it here. -->
    {#if cardState === "failed" && serverId}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="cursor-auto pl-7" onclick={(e) => e.stopPropagation()}>
        <SeatNeededNotice {serverId} {provider} />
      </div>
    {/if}
  </div>
</div>

<!-- Inside the row, so the whole card opens the session; a chip opens its
     item instead, as the row's own buttons do. -->
{#snippet linkedChips()}
  <ArtifactChipRow
    items={linked}
    onOpen={(artifact) => openArtifact(session, artifact, ref.sessionId, serverId)}
    onOpenAll={openAllLinked}
  />
{/snippet}

<!-- Show ⋯ on hover or focus, and always on touch. -->
{#snippet rowActions()}
  <span
    class="flex shrink-0 items-center opacity-0 transition-opacity group-focus-within/agent:opacity-100 group-hover/agent:opacity-100 pointer-coarse:opacity-100 {menuOpen
      ? 'opacity-100'
      : ''}"
  >
    <Popover.Root bind:open={menuOpen}>
      <Popover.Trigger>
        {#snippet child({ props })}
          <button
            {...mergeProps(props, {
              onclick: (e: MouseEvent) => e.stopPropagation(),
            })}
            type="button"
            class="tx-card-action is-icon"
            aria-label="More actions"
            title="More actions"
          >
            <EllipsisIcon size={14} strokeWidth={1.5} />
          </button>
        {/snippet}
      </Popover.Trigger>
      <Popover.Content
        align="end"
        sideOffset={6}
        class="w-auto min-w-44 gap-0.5 p-1"
        onCloseAutoFocus={handleMenuCloseAutoFocus}
      >
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="flex flex-col gap-0.5" onclick={(e) => e.stopPropagation()}>
          {@render cardMenu()}
        </div>
      </Popover.Content>
    </Popover.Root>
  </span>
{/snippet}

{#snippet cardMenu()}
  <!-- Provenance on demand: none of it earns space on the card. A local
       session on an unknown model has nothing to say here. -->
  {#if provenance}
    <div class="text-transcript-meta max-w-60 px-2.5 pt-1 pb-2 break-words text-(--solus-text-tertiary)">
      {provenance}
    </div>
  {/if}
  <TranscriptCardAction
    kind="item"
    onclick={() => {
      menuOpen = false;
      open({ split: true });
    }}
  >
    <PanelRightIcon size={14} strokeWidth={1.5} />
    Open in split view
  </TranscriptCardAction>
  {#if taskId}
    <TranscriptCardAction kind="item" onclick={() => session.goToTask(taskId, "click")}>
      Open its issue
    </TranscriptCardAction>
  {/if}
  <TranscriptCardAction kind="item" onclick={() => void copySessionId()}>
    Copy session ID
  </TranscriptCardAction>
  {#if canStop}
    <TranscriptCardAction kind="item" destructive onclick={stop}>
      Stop {agentName}
    </TranscriptCardAction>
  {/if}
{/snippet}
