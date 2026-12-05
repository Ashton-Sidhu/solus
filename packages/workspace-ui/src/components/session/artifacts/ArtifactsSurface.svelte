<script lang="ts">
  import { tick, untrack } from "svelte";
  import {
    AppWindow as AppsIcon,
    Bot as AgentsIcon,
    CircleDot as IssuesIcon,
    Boxes as ArtifactsIcon,
    FileDiff as ChangesIcon,
    FileText as FilesIcon,
    GitBranch as BranchIcon,
    Image as ImagesIcon,
    Layers as WorksIcon,
    Workflow as AutomationsIcon,
    Search as SearchIcon,
  } from "@lucide/svelte";
  import { GitPullRequestIcon as PullRequestsIcon } from "../../ui/octicons";
  import type { SessionArtifactKind } from "@solus/contracts/session-artifacts";
  import { formatElapsed } from "@solus/client-core/elapsed-time";
  import { serverConnections } from "@solus/client-core/server-connections";
  import type { ChangeKind } from "@solus/client-core/change-breakdown";
  import { changeTotals, isInScope, type OwnedArtifact } from "@solus/client-core/session-overview";
  import { getClientShellContext, getSessionEnvironmentStore, getSettingsContext, getWorkspaceContext } from "../../../contexts";
  import { sessionArtifactsStore } from "../../../contexts/sessions/session-artifacts.store.svelte";
  import { sessionTreeStore } from "../../../contexts/sessions/session-tree.store.svelte";
  import { PAGE_SECONDARY_BTN } from "../../../lib/page-chrome";
  import { sessionTitle } from "../../../lib/sessionUtils";
  import { liveActivityClock } from "../../../lib/shared-clock";
  import { agentConversationMeta } from "../../conversation/agent-conversation/agent-conversation-meta.store.svelte";
  import AgentStateMark from "../../conversation/AgentStateMark.svelte";
  import { agentExecutionLink, agentMarkShowsElapsed } from "../../conversation/lib/agent-link";
  import { openAgentSession } from "../../conversation/agent-conversation/lib/agent-conversation";
  import { diffSummaryStore } from "../../conversation/diff-summary.store.svelte";
  import { relatedSessionTitle, treeAgentRows, type RailAgentRow } from "../../project-panel/lib/rail-agents";
  import AgentsSection from "../../project-panel/AgentsSection.svelte";
  import type { RouteSurfaceProps } from "../../ui/lib/pane-surface";
  import { paneActions } from "../../ui/lib/pane-actions.svelte";
  import { FILTER_SEARCH_INPUT } from "../../ui/list-page/filter-styles";
  import { MiddleTruncate } from "../../ui/middle-truncate";
  import PaneChrome from "../../ui/PaneChrome.svelte";
  import PageEmpty from "../../ui/PageEmpty.svelte";
  import TurnTimeline from "./TurnTimeline.svelte";
  import AgentFilter from "./AgentFilter.svelte";
  import { agentFilterOptions } from "./lib/agent-filter";
  import AgentGroups from "./AgentGroups.svelte";
  import ArtifactCard from "./ArtifactCard.svelte";
  import ChangeKinds from "./ChangeKinds.svelte";
  import ChangeRepositories from "./ChangeRepositories.svelte";
  import ChangeTree from "./ChangeTree.svelte";
  import LineCounts from "./LineCounts.svelte";
  import LinkedRows from "./LinkedRows.svelte";
  import RecentArtifactsRow from "./RecentArtifactsRow.svelte";
  import { highlightedArtifactKey } from "./lib/auto-open";
  import { changeKindShares, changesOfKind } from "./lib/change-kinds";
  import { changeTree, OPEN_TREE_FILE_LIMIT } from "./lib/change-tree";
  import { openArtifact } from "./lib/artifact-open";
  import { SessionOverview } from "./session-overview.svelte";
  import { appsStore } from "../../../contexts/apps/apps.store.svelte";

  let { params, paneId }: RouteSurfaceProps<"artifacts"> = $props();

  const session = getWorkspaceContext();
  const environment = getSessionEnvironmentStore();
  const settings = getSettingsContext();
  const pane = paneActions(() => paneId);

  const serverId = $derived(params.serverId ?? session.serverIdForSession(params.sessionId));
  const overview = new SessionOverview(
    session,
    () => params.sessionId,
    () => serverId,
  );
  const sess = $derived(overview.session);
  const tabId = $derived(session.tabIdForSession(params.sessionId));

  $effect(() => {
    sessionArtifactsStore.ensure(serverId, params.sessionId);
  });
  const hasRecentApp = $derived(overview.recent.some((item) => item.artifact.kind === "app"));
  $effect(() => {
    if (hasRecentApp) return appsStore.watch();
  });
  $effect(() => sessionTreeStore.retain(serverId, params.sessionId));

  const desktopLineage = getClientShellContext().supportsNativeSettings;
  const execution = $derived(session.sessions.executionFor(serverId, params.sessionId));
  const statusLink = $derived(agentExecutionLink(execution, {
    activity: execution?.current?.phase === "running" ? session.sessions.activityFor(serverId, params.sessionId) : null,
  }));
  const ticks = $derived(overview.live || (!!execution?.current && agentMarkShowsElapsed(statusLink.mark))
    || (!desktopLineage && overview.hasLiveAgent));
  $effect(() => {
    if (!ticks) return;
    return liveActivityClock.subscribe((value) => {
      overview.now = value;
    });
  });

  $effect(() => {
    if (!sess?.agentSessionId || sess.id in session.lifecycle.turnSnapshots) return;
    const sessionId = sess.id;
    untrack(() => void session.lifecycle.refreshTurnSnapshots(sessionId));
  });

  $effect(() => {
    const scope = overview.changeScope;
    if (!scope) return;
    diffSummaryStore.refresh(session, params.sessionId, scope, scope.kind === "session" ? sess?.sessionChangedFiles : undefined);
  });

  $effect(() => {
    if (desktopLineage) return;
    const keys = overview.startedSessionKeys;
    if (!keys) return;
    const releases = keys.split("\n").map((key) => {
      const [sessionId, sessionServerId] = key.split(" ");
      const host = sessionServerId || serverId;
      return agentConversationMeta.retain(sessionId, serverConnections.apiFor(host), host);
    });
    return () => releases.forEach((release) => release());
  });

  const title = $derived(sess ? sessionTitle(sess) : "Threads");
  const statusLabel = $derived(sess || overview.tree?.nodes.length ? statusLink.label : null);
  const turnElapsed = $derived(execution?.current && agentMarkShowsElapsed(statusLink.mark)
    ? formatElapsed(Math.max(0, overview.now - execution.current.startedAt)) : null,
  );
  const branch = $derived(sess ? environment.environmentFor(sess.run).branch : null);

  let searchOpen = $state(false);
  let searchEl = $state<HTMLInputElement | null>(null);

  async function openSearch() {
    searchOpen = true;
    await tick();
    searchEl?.focus();
  }

  function handleSearchKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (overview.query) overview.query = "";
    else searchOpen = false;
  }

  const changeLines = $derived(changeTotals(overview.changes));
  const changesCounted = $derived(changeLines !== null);
  const changeKinds = $derived(changeKindShares(overview.changes));
  let pickedChangeKind = $state<ChangeKind | null>(null);
  const changeKind = $derived(changeKinds.some((entry) => entry.kind === pickedChangeKind) ? pickedChangeKind : null);
  const treeChanges = $derived(changesOfKind(overview.changes, changeKind));
  const changesTree = $derived(changeTree(treeChanges, overview.fileRepositories));
  const changeTreesOpen = $derived(treeChanges.length <= OPEN_TREE_FILE_LIMIT || overview.query.trim().length > 0);
  const runningAgents = $derived(desktopLineage ? 0 : overview.agents.filter((row) => row.standing === "live").length);

  const showsChanges = $derived(overview.changes.length > 0);
  const showsAgents = $derived.by(() => {
    if (!desktopLineage) return overview.agents.length > 0;
    if (overview.agentScope !== "all" && overview.agentScope !== params.sessionId) return false;
    const { tree, stale } = sessionTreeStore.viewFor(params.sessionId, serverId);
    const query = overview.query.trim().toLowerCase();
    return stale
      || !!tree?.relations?.some((row) => relatedSessionTitle(row, serverId, session).toLowerCase().includes(query))
      || treeAgentRows(tree, params.sessionId, serverId).some((row) =>
        row.title.toLowerCase().includes(query) && isInScope(overview.scope, row.startedAt),
      );
  });
  const cardCount = $derived([showsChanges, showsAgents].filter(Boolean).length + overview.linkCards.length);
  const filterOptions = $derived(agentFilterOptions(params.sessionId, overview.agentChoices));
  const LINK_ICONS = {
    "pull-request": PullRequestsIcon,
    issue: IssuesIcon,
    work: WorksIcon,
    app: AppsIcon,
    automation: AutomationsIcon,
    file: FilesIcon,
    image: ImagesIcon,
  } satisfies { [Kind in SessionArtifactKind]: typeof PullRequestsIcon };

  const highlightKey = $derived(highlightedArtifactKey(sessionArtifactsStore.lastChangeFor(params.sessionId), Date.now()));

  function openChange(path: string) {
    const owner = overview.changeOwners.get(path) ?? params.sessionId;
    if (owner !== params.sessionId) {
      session.router.navigate({ name: "artifacts", params: { sessionId: owner, serverId } });
      return;
    }
    if (tabId) session.showDiff(tabId, overview.changeScope ?? { kind: "session" }, path);
  }

  function openRepositoryChange(repositoryPath: string) {
    if (tabId) session.showRepositoryDiff(tabId, repositoryPath, overview.changeScope ?? { kind: "session" });
  }

  function openAgent(row: RailAgentRow, split: boolean) {
    if (row.kind === "subagent") {
      session.router.navigate({ name: "subagent", params: { sessionId: params.sessionId, messageId: row.id, serverId } });
      return;
    }
    if (!row.ref || row.pending) return;
    void openAgentSession(
      row.ref,
      row.provider ?? row.ref.provider,
      row.ref.serverId ?? serverId,
      params.sessionId,
      {
        resume: (resumed, opts) => session.opening.resumeSession(resumed, opts),
        openInSplit: (openedTabId) => session.openTabAsSurface(openedTabId),
      },
      { split },
    );
  }

  function openLinked(entry: OwnedArtifact) {
    openArtifact(session, entry.artifact, entry.ownerSessionId);
  }
</script>

<div class="flex h-full min-h-0 w-full flex-col bg-(--solus-container-bg)" data-testid="artifacts-surface">
  <div class="min-h-0 flex-1 overflow-y-auto overscroll-y-contain pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:w-0">
    <header class="px-5 pt-4">
      <div class="flex h-7 min-w-0 items-center gap-2 pr-[max(0px,var(--solus-pane-chrome-inset,0px))]">
        <h2 class="m-0 min-w-0 flex-1 truncate text-[17px] leading-7 font-semibold tracking-[-0.014em] text-foreground" {title}>{title}</h2>
        {#if searchOpen}
          <div
            class="-mr-1.5 flex h-7 w-56 min-w-0 shrink items-center gap-2 rounded-lg px-2 text-workspace-chrome shadow-[0_0_0_.5px_color-mix(in_oklch,var(--primary)_45%,transparent)]"
          >
            <SearchIcon size={14} class="shrink-0 text-muted-foreground" />
            <input
              bind:this={searchEl}
              bind:value={overview.query}
              type="text"
              class={FILTER_SEARCH_INPUT}
              placeholder="Search"
              aria-label="Search this session"
              data-testid="artifacts-search"
              onkeydown={handleSearchKeydown}
              onblur={() => {
                if (!overview.query) searchOpen = false;
              }}
            />
          </div>
        {:else}
          <button
            type="button"
            class="-mr-1.5 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors duration-(--duration-base) ease-(--ease-premium) hover:bg-[var(--wash-2)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-(--solus-accent-border-medium) pointer-coarse:tap-area"
            aria-label="Search this session"
            title="Search this session"
            data-testid="artifacts-search-open"
            onclick={openSearch}
          >
            <SearchIcon size={16} />
          </button>
        {/if}
      </div>
      {#if statusLabel && !statusLink.mark}<span class="sr-only">{statusLabel}</span>{/if}
      {#if statusLink.mark || branch}
        <div class="mt-1 flex min-w-0 items-center gap-3.5 text-xs text-muted-foreground">
          {#if statusLink.mark}
            <span class="flex shrink-0 items-center gap-1.5">
              <AgentStateMark mark={statusLink.mark} label={statusLink.label} />
              {#if turnElapsed}<span class="tabular-nums">{turnElapsed}</span>{/if}
            </span>
          {/if}
          {#if branch}
            <span class="flex min-w-0 items-center gap-1.5 overflow-hidden" title="Branch">
              <BranchIcon size={13} class="shrink-0 opacity-80" />
              <MiddleTruncate value={branch} class="font-mono text-[11px]" />
            </span>
          {/if}
        </div>
      {/if}
    </header>

    {#if !overview.artifacts && !overview.tree && !sess}
      {#if sessionArtifactsStore.hasFailed(params.sessionId)}
        <PageEmpty tone="muted" compact title="Couldn't load artifacts.">
          {#snippet actions()}
            <button type="button" class={PAGE_SECONDARY_BTN} onclick={() => sessionArtifactsStore.reload(params.sessionId)}>
              Try again
            </button>
          {/snippet}
        </PageEmpty>
      {:else}
        <div class="flex flex-col gap-2.5 px-3.5 pt-4" aria-busy="true" aria-label="Loading artifacts">
          {#each Array(3) as _, i (i)}
            <div class="h-24 animate-pulse rounded-2xl bg-[var(--wash-2)]" style="opacity:{1 - i * 0.25}"></div>
          {/each}
        </div>
      {/if}
    {:else if !overview.hasAnything}
      <PageEmpty icon={ArtifactsIcon} compact title="Nothing here yet.">
        The session's turns, its changed files, the agents it starts, and the pull requests, works, and files it links appear here.
      </PageEmpty>
    {:else}
      {#if overview.recent.length > 0}
        <div class="px-3.5 pt-4">
          <RecentArtifactsRow items={overview.recent} serverIdOf={() => serverId} isDark={settings.isDark} onOpen={(item) => openLinked(item.owned)} />
        </div>
      {/if}
      {#if filterOptions.length > 0}
        <div class="px-3.5 {overview.recent.length > 0 ? 'pt-2.5' : 'pt-4'}">
          <AgentFilter options={filterOptions} selected={overview.agentScope} onSelect={(scope) => overview.selectAgent(scope)} />
        </div>
      {/if}
      <div class="px-3.5 {overview.recent.length > 0 || filterOptions.length > 0 ? 'pt-2.5' : 'pt-4'}">
        {#if overview.turns.length > 0}
          <div class="rounded-2xl bg-(--solus-tx-card-bg) shadow-[shadow:var(--solus-tx-card-shadow)]">
            <TurnTimeline
              turns={overview.turns}
              toolCallTimes={overview.toolCallTimes}
              agentCallTimes={overview.agentCallTimes}
              turnCosts={overview.turnCosts}
              live={overview.timelineLive}
              scopeTurnId={overview.scopeTurnId}
              onScope={(turnId) => (overview.scopeTurnId = turnId)}
              onLoadEarlier={sess?.historyTruncated && tabId ? () => void session.lifecycle.expandHistory(tabId, { full: true }) : undefined}
              loadingEarlier={sess?.loadingHistory ?? false}
            />
          </div>
        {/if}
        {#if overview.focusCopiedAt !== null}
          <p class="m-0 px-1.5 pt-2 text-xs text-muted-foreground">
            Another host runs this session. This is the copy from {formatElapsed(overview.now - overview.focusCopiedAt)} ago.
          </p>
        {/if}
      </div>

      {#if cardCount === 0}
        <PageEmpty compact title="Nothing in this view.">
          This agent, turn, or search has no matches.
          {#snippet actions()}
            <button type="button" class={PAGE_SECONDARY_BTN} onclick={() => overview.clear()}>Show everything</button>
          {/snippet}
        </PageEmpty>
      {:else}
        <div class="px-3.5 pt-2.5 {cardCount > 1 ? '@min-[44rem]/pane:columns-2 @min-[44rem]/pane:gap-2.5' : ''}">
          {#if showsChanges}
            <ArtifactCard icon={ChangesIcon} title="Changes" count={overview.changes.length}>
              {#snippet summary()}
                {#if changeLines}<LineCounts columns additions={changeLines.additions} deletions={changeLines.deletions} />{/if}
              {/snippet}
              {#if changeKinds.length > 1}
                <ChangeKinds kinds={changeKinds} selected={changeKind} onSelect={(kind) => (pickedChangeKind = kind)} />
              {/if}
              {#if overview.changeRepositories.length > 0 && !overview.query.trim()}
                <ChangeRepositories repositories={overview.changeRepositories} {serverId} onOpen={tabId ? openRepositoryChange : undefined} />
              {/if}
              <ChangeTree tree={changesTree} {serverId} counted={changesCounted} startsOpen={changeTreesOpen} onOpen={tabId || overview.agentChoices.length > 0 ? openChange : undefined} />
            </ArtifactCard>
          {/if}
          {#if showsAgents && desktopLineage}
            {#key params.sessionId}
              <AgentsSection
                sessionId={params.sessionId}
                {serverId}
                {tabId}
                active
                surface="threads"
                query={overview.query}
                turnWindow={overview.scope}
              />
            {/key}
          {:else if showsAgents}
            <ArtifactCard icon={AgentsIcon} title="Agents" count={overview.agents.length}>
              {#snippet summary()}
                {#if runningAgents > 0}
                  <span class="shrink-0 text-xs tabular-nums text-(--solus-status-running)">{runningAgents} running</span>
                {/if}
              {/snippet}
              <AgentGroups rows={overview.agents} {serverId} onOpen={openAgent} />
            </ArtifactCard>
          {/if}
          {#each overview.linkCards as section (section.kind)}
            <ArtifactCard icon={LINK_ICONS[section.kind]} title={section.title} count={section.items.length}>
              <LinkedRows entries={section.items} query={overview.query} {highlightKey} onOpen={openLinked} />
            </ArtifactCard>
          {/each}
        </div>
      {/if}
    {/if}
  </div>
</div>
<PaneChrome
  onClose={pane.close}
  onToggleMaximize={pane.toggleMaximize}
  maximized={pane.maximized}
  closeLabel="Close threads"
/>
