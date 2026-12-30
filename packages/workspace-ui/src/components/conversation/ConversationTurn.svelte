<script lang="ts">
  import type { ProviderStartup } from "@solus/contracts/provider-startup";
  import type { Snippet } from "svelte";
  import type { StatusCardState, TurnStartKind } from "@solus/contracts/types";
  import type { ToolHistoryStore } from "../../contexts/workspace/tool-history.store";
  import type { ReplySegment } from "@solus/client-core/reply-pull-requests";
  import { getClientShellContext, getSettingsContext, getWorkspaceContext, hosts } from "../../contexts";
  import { runningServers } from "../../contexts/running-servers/running-servers.store.svelte";
  import { repliesBeforeUpdates } from "@solus/client-core/fold-visibility";
  import { backgroundWorkIsServers, watchedPullRequests } from "@solus/client-core/background-work";
  import { backgroundServersOf, NO_BACKGROUND_SERVERS } from "./lib/background-servers";
  import { isSectionShown } from "../project-panel/lib/panel-items";
  import { sessionArtifactsStore } from "../../contexts/sessions/session-artifacts.store.svelte";
  import { turnReplyCards } from "./lib/turn-reply-cards";
  import { NO_BURST, type UserBurst } from "./lib/user-burst";
  import { type Turn, type GroupedItem, hasFoldedWork, isRelayTurn, itemKey, needsLiveRow, shouldAnimateTurnEntry, visibleTurnBody } from "./lib/turns";
  import { backgroundRows, describeBackgroundWait } from "./lib/activity-summary";
  import BackgroundWorkRow from "./BackgroundWorkRow.svelte";
  import McpTaskRows from "./McpTaskRows.svelte";
  import ResourceWatchRows from "./ResourceWatchRows.svelte";
  import { mcpStore } from "../../contexts/mcp";
  import { shownBackgroundRecords } from "@solus/client-core/background-item";
  import { MCP_TASKS } from "@solus/client-core/mcp-task-row";
  import { RESOURCE_WATCHES } from "@solus/client-core/resource-watch-row";
  import { runHost } from "../../contexts/workspace/run-location";
  import TurnActivityRow from "./TurnActivityRow.svelte";
  import StatusCard from "./StatusCard.svelte";
  import TurnEndDivider from "./TurnEndDivider.svelte";
  import TurnFailureRow from "./TurnFailureRow.svelte";
  import ToolInputStatus from "./ToolInputStatus.svelte";
  import TurnArtifacts from "./TurnArtifacts.svelte";
  import TurnImageGallery from "./TurnImageGallery.svelte";
  import ThoughtRow from "./ThoughtRow.svelte";
  import ToolGroupItem from "./ToolGroupItem.svelte";
  import ToolOutputStrip from "./ToolOutputStrip.svelte";
  import { EMPTY_TOOL_STRIP, hasToolStrip, toolStrip } from "@solus/client-core/tool-outputs";
  import { focusToolLine, toolGroupOf, turnStripTools } from "./lib/tool-output-strip";
  import { getTranscriptDisclosure } from "./lib/transcript-disclosure.svelte";
  import { getSubagentOwner } from "./lib/subagent-owner";
  import { openToolLine, toolGroupKey } from "./lib/open-tool-lines";
  import McpAppLiveCard from "./McpAppLiveCard.svelte";
  import { mcpAppLiveToolName } from "@solus/contracts/mcp-apps";
  import { measureMount } from "../../lib/mount-timing";
  measureMount("ConversationTurn");
  let { turn, burst = NO_BURST, index, total, expanded, isAwaitingInput, activityLabel, setupLabel, providerStartup, turnStart, attempt,
    hasBackgroundWork = false, onStopBackgroundWork = async () => {}, history, onToggle, onRetry, transcriptItem, serverId,
    settledSetupCard, tabId, nextStartedAt = null }: {
    turn: Turn;
    burst?: UserBurst; index: number; total: number; expanded: boolean; isAwaitingInput: boolean;
    activityLabel?: string;
    providerStartup?: ProviderStartup | null;
    setupLabel?: string; turnStart: TurnStartKind | null; attempt: number;
    hasBackgroundWork?: boolean; onStopBackgroundWork?: () => Promise<void>; history: ToolHistoryStore;
    onToggle: (expanded: boolean) => void; onRetry?: () => void;
    transcriptItem: Snippet<[GroupedItem, boolean, UserBurst?, ReplySegment[]?]>;
    serverId?: string;
    settledSetupCard?: StatusCardState;
    tabId: string;
    nextStartedAt?: number | null;
  } = $props();
  const settings = getSettingsContext();
  let hasShownActivity = $state(false);
  const activity = $derived(visibleTurnBody(turn, settings.showToolCalls));
  const body = $derived(turn.live || expanded || hasShownActivity ? activity : turn.visibleWhenCollapsed);
  $effect(() => {
    if (turn.live || expanded) hasShownActivity = true;
  });
  const items = $derived([...body, ...turn.tail]);
  const keepsReplies = $derived(!expanded && !turn.live
    && (!!turn.parts || turn.visibleWhenCollapsed.some((item) => item.kind === "assistant")));
  const ruleIndex = $derived(keepsReplies
    ? items.findIndex((item) => turn.visibleWhenCollapsed.includes(item) || turn.tail.includes(item))
    : body.length);
  const endedReplies = $derived(keepsReplies && turn.parts
    ? repliesBeforeUpdates([...turn.body, ...turn.tail], new Set([...turn.visibleWhenCollapsed, ...turn.tail]))
    : null);
  const session = getWorkspaceContext();
  const shell = getClientShellContext();
  const isSubagentTurn = !!getSubagentOwner();
  const ownSession = $derived(isSubagentTurn ? undefined : session.sessionFor(tabId));
  const replyCards = $derived(
    turn.live ? null : turnReplyCards(turn, sessionArtifactsStore.artifactsFor(ownSession?.id)?.own ?? [], nextStartedAt),
  );
  const NO_PLACED_PULL_REQUESTS: ReadonlySet<string> = new Set();
  const ownSessionId = $derived(ownSession?.id);
  const ownServerId = $derived(runHost(ownSession?.run));
  $effect(() => {
    if (index !== total - 1 || !ownSessionId || !ownServerId) return;
    mcpStore.tasks.follow(ownServerId, ownSessionId);
    mcpStore.watches.follow(ownServerId, ownSessionId);
  });
  const mcpTasks = $derived(index === total - 1 ? shownBackgroundRecords(MCP_TASKS, mcpStore.tasks.recordsOf(ownSessionId), turn.startedAt) : []);
  const resourceWatches = $derived(
    index === total - 1 ? shownBackgroundRecords(RESOURCE_WATCHES, mcpStore.watches.recordsOf(ownSessionId), turn.startedAt) : [],
  );
  const watchedPulls = $derived.by(() => {
    if (index !== total - 1 || turn.live) return [];
    const artifacts = sessionArtifactsStore.artifactsFor(ownSessionId)?.own ?? [];
    return watchedPullRequests(artifacts.flatMap((artifact) => (artifact.kind === "pull-request" ? [artifact.link] : [])));
  });
  const hasAction = $derived(index === total - 1 && ownSession?.backgroundTasks?.some((task) => task.needsUserAction));
  const backgroundWorkIsMcpTasks = $derived(!ownSession?.backgroundTasks?.length && mcpTasks.some(MCP_TASKS.isLive) && describeBackgroundWait(turn.body) === null);
  const backgroundServerStore = $derived(
    hasBackgroundWork && index === total - 1 && ownServerId ? runningServers.forHost(ownServerId) : null,
  );
  $effect(() => {
    if (backgroundServerStore && ownServerId && hosts.get(ownServerId).me.may("host.use")) return backgroundServerStore.retainCheckouts([]);
  });
  const backgroundServers = $derived(
    backgroundServerStore && ownSessionId ? backgroundServersOf(backgroundServerStore.servers, ownSessionId) : NO_BACKGROUND_SERVERS,
  );
  const hidesBackgroundRow = $derived.by(() => {
    if (!settings.hideServerBackgroundWork || !ownSession) return false;
    const tasks = ownSession.backgroundTasks;
    return backgroundWorkIsServers(
      ownSession.status === "background" && !hasAction,
      hasAction ? tasks?.filter((task) => !task.needsUserAction) : tasks,
      backgroundServers.count,
    );
  });
  const disclosure = getTranscriptDisclosure();
  const outputs = $derived(turn.live || expanded ? EMPTY_TOOL_STRIP : toolStrip(turnStripTools(turn)));

  function openToolOutput(toolId: string, chip: HTMLElement): void {
    const group = toolGroupOf(turn, toolId);
    if (!group) return;
    onToggle(false);
    openToolLine(disclosure, toolGroupKey(group[0]?.id), toolId);
    void history.load(group);
    void focusToolLine(chip, toolId);
  }
</script>

{#snippet outputStrip()}<ToolOutputStrip strip={outputs} onOpen={openToolOutput} />{/snippet}

{#if turn}
{@const skipMotion = !shouldAnimateTurnEntry(
  turn,
  index,
  total,
)}
{@const isLastTurn = index === total - 1}
{@const live = turn.live}
{@const working = live && isLastTurn && !isAwaitingInput}
{@const hasSummaryRow =
  !live &&
  (hasFoldedWork(turn, activity) || turn.end?.kind === "failed")}
{@const relayTurn = isRelayTurn(turn)}
{#snippet turnContent()}
{#if settledSetupCard}
  <StatusCard card={settledSetupCard} {skipMotion} />
{/if}
{#snippet summaryRow()}
  <TurnActivityRow
    {turn}
    live={false}
    {expanded}
    {serverId}
    attempt={isLastTurn ? (attempt) : 1}
    onToggle={() => onToggle(expanded)}
    strip={hasToolStrip(outputs) ? outputStrip : undefined}
    onRetry={turn.end?.kind === "failed" && isLastTurn
      ? onRetry
      : undefined}
  />
{/snippet}
{#if hasSummaryRow}
  {@render summaryRow()}
{/if}
{#if items.length > 0}
  <div class="turn-items space-y-(--turn-item-gap)">
    {#if body.length > 0 && expanded && settings.showToolCalls}
      <div class="turn-item" class:is-open={hasSummaryRow}><ToolInputStatus tools={turn.tools} history={history} /></div>
    {/if}
    {#each items as item, itemIdx (itemKey(item))}
      {@const folds = itemIdx < body.length && !turn.visibleWhenCollapsed.includes(item)}
      <div
        class="turn-item"
        data-body-kind={itemIdx < body.length ? item.kind : undefined}
        data-item-key={itemKey(item)}
        hidden={folds && !live && !expanded}
        class:is-open={hasSummaryRow && itemIdx < body.length && expanded}
        style:--turn-item-gap={endedReplies?.has(item) ? "1rem" : undefined}
      >
        {#if hasSummaryRow && itemIdx === ruleIndex}<div class="turn-rule" class:-mt-1.5={!expanded}></div>{/if}
        {#if item.kind === "tool-group"}
          <ToolGroupItem
            history={history}
            tools={item.messages}
            steps={item.steps}
            {skipMotion}
            working={working && itemIdx === body.length - 1}
            {activityLabel}
            turnStart={working && providerStartup === undefined ? turnStart : null}
            backgroundWait={working && !hasAction
              ? describeBackgroundWait(turn.body)
              : null}
          />
          {#if live}
            {#each item.messages as tool (tool.id)}
              {@const liveToolName = mcpAppLiveToolName(tool.toolName)}
              {#if liveToolName && ownSession}
                <McpAppLiveCard
                  message={tool}
                  toolName={liveToolName}
                  sessionId={ownSession.id}
                  {tabId}
                  onSend={(text) => session.dispatch.sendMessage(text, undefined, tabId, "queue")}
                />
              {/if}
            {/each}
          {/if}
        {:else if item.kind === "turn-end"}
          {#if item.end.kind === "failed"}
            <TurnFailureRow detail={item.end.detail} />
          {:else}
            <TurnEndDivider end={item.end} {serverId} {skipMotion} />
          {/if}
        {:else if item.kind === "thought"}
          <ThoughtRow message={item.message} {skipMotion} live={working && itemIdx === body.length - 1} />
        {:else}
          {@render transcriptItem(
            item,
            skipMotion,
            undefined,
            item.kind === "assistant" && itemKey(item) === replyCards?.replyId ? replyCards.segments : undefined,
          )}
        {/if}
      </div>
    {/each}
  </div>
{/if}
{/snippet}
{#if relayTurn && turn.lead?.kind === "system"}
  <div class="flex min-w-0 flex-col gap-1.5" data-testid="relay-entry" data-nav-msg-id={turn.lead.message.id}>{@render turnContent()}</div>
{:else}
  {#if turn.lead}
    {@render transcriptItem(turn.lead, skipMotion, burst)}
  {/if}
  {@render turnContent()}
{/if}
<TurnImageGallery messages={turn.images} {serverId} {tabId} />
{#if !live && !isSubagentTurn}
  <TurnArtifacts {turn} {nextStartedAt} {tabId} placedPullRequests={replyCards?.placed ?? NO_PLACED_PULL_REQUESTS} />
{/if}
{#if !live && turn.end && turn.end.kind !== "failed"}
  <TurnEndDivider
    end={turn.end}
    onRetry={isLastTurn ? onRetry : undefined}
    {skipMotion}
    {serverId}
  />
{/if}
{@const showOrdinary = hasBackgroundWork && isLastTurn && !live && !backgroundWorkIsMcpTasks && !hidesBackgroundRow}
{#if showOrdinary || hasAction || watchedPulls.length}
  <BackgroundWorkRow
    {tabId}
    {...backgroundRows(turn.body, ownSession?.backgroundTasks, showOrdinary)}
    pullRequests={watchedPulls}
    serverAddresses={backgroundServers.addresses}
    onOpenSubagent={ownSessionId ? (call) => session.openSubagent({ sessionId: ownSessionId, serverId: ownServerId }, call) : undefined}
    onShowServers={shell.hasProjectPanel && isSectionShown(settings.projectPanelHiddenItems, "servers") ? () => session.revealRunningServers(tabId) : undefined}
    onStop={onStopBackgroundWork}
  />
{/if}
{#if mcpTasks.length}
  <McpTaskRows {tabId} tasks={mcpTasks} />
{/if}
{#if resourceWatches.length}
  <ResourceWatchRows {tabId} watches={resourceWatches} />
{/if}
{#if working && needsLiveRow(turn, settings.showToolCalls)}
  <TurnActivityRow
    {turn}
    live
    {activityLabel}
    {setupLabel}
    {providerStartup}
    turnStart={providerStartup === undefined ? turnStart : null}
    backgroundWait={hasAction ? null : describeBackgroundWait(turn.body)}
    expanded={false}
    attempt={attempt}
    onToggle={() => {}}
  />
{/if}
{/if}

<style>
  .turn-items { --turn-item-gap: 0.5rem; }
  @container pane (width < 30rem) {
    .turn-items { --turn-item-gap: 0.75rem; }
  }
  .turn-item:is([data-body-kind="assistant"], [data-body-kind="thought"], [data-body-kind="tool-group"], [data-body-kind="browser-completion"], [data-body-kind="question"]):has(+ .turn-item:is([data-body-kind="thought"], [data-body-kind="tool-group"], [data-body-kind="browser-completion"], [data-body-kind="question"]):not([hidden])),
  .turn-item:is([data-body-kind="thought"], [data-body-kind="tool-group"], [data-body-kind="browser-completion"], [data-body-kind="question"]):has(+ .turn-item[data-body-kind="assistant"]:not([hidden])) {
    --turn-item-gap: 0.125rem;
  }

  .turn-item.is-open { position: relative; margin-left: 0.9375rem; padding-left: 0.75rem; border-left: 0.0625rem solid color-mix(in oklch, var(--foreground) 9%, transparent); }
  .turn-item.is-open { --hover-rail-clear: 0.8125rem; --hover-rail-indent: 1.75rem; }
  .turn-item.is-open:has(+ .turn-item.is-open)::after { content: ""; position: absolute; left: -0.0625rem; top: 100%; width: 0.0625rem; height: var(--turn-item-gap); background: color-mix(in oklch, var(--foreground) 9%, transparent); }
  .turn-rule { height: 0.0625rem; margin-bottom: 0.375rem; background: color-mix(in oklch, var(--foreground) 8%, transparent); }
</style>
