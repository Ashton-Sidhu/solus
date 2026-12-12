<script lang="ts">
  import {
    ChevronsDownUp as CollapseIcon,
    ChevronsUpDown as ExpandIcon,
    Download as ExportIcon,
    Ellipsis as MoreIcon,
    MessageSquare as SessionIcon,
    PenLine as ComposeIcon,
    PanelLeft as ListIcon,
    Settings2 as SetupIcon,
  } from "@lucide/svelte";
  import type { TurnFlagKind } from "@solus/contracts/observability-types";
  import { tick, untrack } from "svelte";
  import { getWorkspaceContext, serversStore } from "../../../contexts";
  import type { PaneId } from "../../../contexts/workspace/routing/location";
  import { diffHeaderStats } from "../../../lib/diffTreeAdapter";
  import { diffViewPreferences } from "../../../lib/diff-view-preferences.svelte";
  import { PAGE_PILL_GROUP, PAGE_PILL_ICON_BTN } from "../../../lib/page-chrome";
  import { parsePatchFileList } from "../../../lib/pierre-diff";
  import { toasts } from "../../../lib/toasts";
  import DiffLayoutToggle from "../../diff/DiffLayoutToggle.svelte";
  import { Button } from "../../ui/button";
  import * as DropdownMenu from "../../ui/dropdown-menu";
  import TaskIcon from "../../ui/TaskIcon.svelte";
  import { insightsStore, type TurnChangeReading } from "../insights.store.svelte";
  import { turnAttributeRows } from "../lib/attribute-rows";
  import { singleLine } from "../lib/format";
  import { promptsByTrace, sessionSummaryView } from "../lib/session-summary";
  import { downloadText } from "../lib/trace-export";
  import { firstFailingSpanId, traceExportFileName, traceExportJson } from "../lib/turn-analysis";
  import { turnHeadline } from "../lib/turn-headline";
  import { turnHostLabel, turnHostServerId } from "../lib/turn-hosts";
  import { turnStatusMark } from "../lib/turn-status";
  import { buildTurnSteps, checkRunNumbers, findStep } from "../lib/turn-steps";
  import { turnVerification } from "../lib/turn-verification";
  import { buildTraceView } from "../lib/waterfall";
  import type { OrganizationTurn } from "../organization-insights.store.svelte";
  import TurnFlagMenu from "../TurnFlagMenu.svelte";
  import SessionTurnPicker from "./SessionTurnPicker.svelte";
  import TurnBar from "./TurnBar.svelte";
  import TurnChanges from "./TurnChanges.svelte";
  import TurnConversation from "./TurnConversation.svelte";
  import TurnReadingsLine from "./TurnReadingsLine.svelte";
  import TurnSidePanel from "./TurnSidePanel.svelte";
  import TurnSkeleton from "./TurnSkeleton.svelte";
  import TurnSteps from "./TurnSteps.svelte";
  import TurnTabs, { type TurnTab } from "./TurnTabs.svelte";

  interface Props {
    traceId: string;
    spanId: string | null;
    paneId?: PaneId;
    fullScreen: boolean;
    onToggleList?: () => void;
    listLabel: string;
    onClose: () => void;
    position: number;
    total: number;
    onStep: (delta: number) => void;
    organization?: OrganizationTurn | null;
  }

  let { traceId, spanId, paneId, fullScreen, onToggleList, listLabel, onClose, position, total, onStep, organization = null }: Props = $props();

  const LIVE_REFRESH_MS = 2_000;
  const PANEL_FITS_PX = 920;
  const workspace = getWorkspaceContext();

  let loading = $state(true);
  let tab = $state<TurnTab>("steps");
  let pageWidth = $state(0);
  let overlayOpen = $state(false);
  let allCollapsed = $state(false);
  let moreOpen = $state(false);
  let steps = $state<ReturnType<typeof TurnSteps> | null>(null);
  let conversation = $state<ReturnType<typeof TurnConversation> | null>(null);
  let changes = $state<ReturnType<typeof TurnChanges> | null>(null);

  $effect(() => {
    const id = traceId;
    if (organization) return;
    loading = true;
    void insightsStore.loadTurnFlags();
    void insightsStore.loadTrace(id).then((trace) => {
      if (id !== traceId) return;
      loading = false;
      const tracedSessionId = trace?.spans.find((span) => span.sessionId)?.sessionId;
      if (!tracedSessionId) return;
      void insightsStore.loadSessionSummary(tracedSessionId);
      void insightsStore.loadSessionName(tracedSessionId);
      if (trace?.spans[0]?.hostId) return;
      void workspace.issuesStore.ensureSessionBinding(tracedSessionId, insightsStore.serverId ?? undefined);
    });
  });

  const organizationRead = $derived(organization?.read);
  const trace = $derived(organization ? (organizationRead?.status === "ready" ? organizationRead.value : null) : insightsStore.trace(traceId));
  const isReading = $derived(organization ? !organizationRead || organizationRead.status === "loading" : loading);
  const view = $derived(buildTraceView(trace));
  const root = $derived(view?.root ?? null);
  const sessionId = $derived(root?.sessionId ?? null);
  const pulledHostId = $derived(organization ? null : (root?.hostId ?? null));
  const sessionServerId = $derived(pulledHostId ? turnHostServerId(pulledHostId, serversStore.servers) : insightsStore.serverId);
  const session = $derived(sessionId && !organization ? insightsStore.sessionSummary(sessionId) : null);
  const isLive = $derived(root != null && root.endedAt == null);

  $effect(() => {
    const id = traceId;
    if (!isLive || organization) return;
    const timer = setInterval(() => void insightsStore.reloadTrace(id), LIVE_REFRESH_MS);
    return () => {
      clearInterval(timer);
      void insightsStore.reloadTrace(id).then((settled) => {
        const settledSessionId = settled?.spans.find((span) => span.sessionId)?.sessionId;
        if (settledSessionId) void insightsStore.loadSessionSummary(settledSessionId);
      });
    };
  });

  const prompt = $derived(root?.attrs.prompt ?? "");
  const boundTask = $derived(workspace.issuesStore.taskForSession(sessionId));
  const taskId = $derived(root?.attrs.issueId || session?.issueId || boundTask?.id || null);
  const task = $derived(workspace.issuesStore.peek(taskId) ?? boundTask);
  const taskTitle = $derived(task?.title || session?.taskTitle || root?.attrs.taskTitle || null);
  const listedRows = $derived(organization ? organization.rows : insightsStore.volumeRows);
  const sessionName = $derived(sessionId && !organization ? insightsStore.sessionName(sessionId) : null);
  const title = $derived(singleLine(prompt) || sessionName || "No prompt text recorded");
  const flag = $derived(organization ? null : (insightsStore.turnFlags.get(traceId) ?? null));

  const tree = $derived(view ? buildTurnSteps(view, insightsStore.showSolusInternals) : null);
  const verification = $derived(trace ? turnVerification(trace.spans) : null);
  const runNumbers = $derived(checkRunNumbers(verification?.targets ?? []));
  const headline = $derived(root && verification && view ? turnHeadline(root, session, listedRows, verification, view.totalMs) : null);
  const statusMark = $derived(root ? turnStatusMark(isLive ? { status: "unknown", durationMs: null } : root) : null);
  const failingSpanId = $derived(view && root?.status === "error" ? firstFailingSpanId(view) : null);
  const sessionTurns = $derived(session ? sessionSummaryView(session, promptsByTrace(listedRows), traceId, sessionName) : null);
  const attributes = $derived(root && view ? turnAttributeRows(root, view) : null);
  const selectedStep = $derived(tree ? findStep(tree.steps, spanId) : null);

  const pulledHostLabel = $derived(
    pulledHostId ? turnHostLabel({ hostId: pulledHostId, hostname: root?.attrs.hostname ?? null }, serversStore.servers, insightsStore.serverId) : null,
  );
  const turnChange = $derived<TurnChangeReading | null>(
    organization ? null : pulledHostLabel ? { status: "elsewhere", host: pulledHostLabel } : insightsStore.turnChange(traceId),
  );
  const sessionRecordCtx = $derived(sessionId && !pulledHostId && !organization ? workspace.ctxForSessionRecord(sessionId) : null);
  $effect(() => {
    if (!sessionRecordCtx || isLive || !root) return;
    void insightsStore.loadTurnChange(sessionRecordCtx, traceId);
  });
  const changedFiles = $derived(turnChange?.status === "ready" && turnChange.patch ? parsePatchFileList(turnChange.patch) : []);
  const changedLines = $derived(changedFiles.length > 0 ? diffHeaderStats(changedFiles) : null);
  const noConversation = $derived(
    organization
      ? "This page reads the numbers of your organization. The messages stay with the host that ran the turn."
      : pulledHostLabel && !sessionServerId
        ? `This turn ran on ${pulledHostLabel}. Connect to that host to read the messages.`
        : null,
  );

  const panelFits = $derived(pageWidth >= PANEL_FITS_PX);
  const panelOpen = $derived(panelFits ? insightsStore.turnPanelOpen : overlayOpen);

  $effect(() => {
    void traceId;
    untrack(() => (allCollapsed = false));
  });

  function setPanelOpen(next: boolean): void {
    if (panelFits) insightsStore.setTurnPanelOpen(next);
    else overlayOpen = next;
  }

  function openTurn(id: string): void {
    if (organization) organization.onOpenTurn(id);
    else workspace.openInsightsTurn(id);
  }

  function selectStep(id: string | null): void {
    if (organization) organization.onOpenSpan(id);
    else workspace.replaceWithInsightsTurn(traceId, id ?? undefined);
    if (id) setPanelOpen(true);
    else if (!panelFits) overlayOpen = false;
  }

  function showStep(id: string): void {
    tab = "steps";
    selectStep(id);
  }

  function find(): void {
    if (tab === "conversation") conversation?.openFind();
    else void steps?.openFind();
  }

  export function closeTopLayer(): boolean {
    if (overlayOpen && !panelFits) {
      overlayOpen = false;
      return true;
    }
    if (spanId && tab === "steps") {
      selectStep(null);
      return true;
    }
    return tab === "steps" && (steps?.closeTopLayer() ?? false);
  }

  function collapseAll(): void {
    allCollapsed = !allCollapsed;
    changes?.setAllCollapsed(allCollapsed);
  }

  async function openSessionTask(): Promise<void> {
    if (!sessionId) return;
    const bound = boundTask ?? (await workspace.issuesStore.ensureSessionBinding(sessionId, insightsStore.serverId ?? undefined));
    const destinationTaskId = taskId ?? bound?.id ?? null;
    if (destinationTaskId) workspace.goToTask(destinationTaskId, "click");
  }

  async function revealSession(): Promise<string | null> {
    if (!sessionId) return null;
    if (!sessionServerId) {
      toasts.error("That session ran on a host this client is not connected to");
      return null;
    }
    const tabId = await workspace.revealSession(sessionId, sessionServerId);
    if (!tabId) toasts.error("That session is no longer on its host");
    return tabId;
  }

  async function openPromptInComposer(): Promise<void> {
    const tabId = await revealSession();
    if (tabId && prompt) workspace.update({ pendingInput: prompt });
  }

  function exportTrace(): void {
    if (trace && view && root) downloadText(traceExportFileName(traceId), traceExportJson(trace, view, root));
  }

  async function runMenuAction(action: () => void): Promise<void> {
    moreOpen = false;
    await tick();
    action();
  }

  function setFlag(kind: TurnFlagKind, note: string): void {
    void insightsStore.setTurnFlag(traceId, kind, note).catch(() => toasts.error("Could not save the mark"));
  }

  function clearFlag(): void {
    void insightsStore.clearTurnFlag(traceId).catch(() => toasts.error("Could not clear the mark"));
  }
</script>

{#snippet barActions()}
  {#if !organization}
    <Button
      variant="ghost"
      size="sm"
      class="h-8 gap-2 rounded-full bg-background px-3.5 text-workspace-chrome font-normal shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_1px_6px_color-mix(in_oklch,var(--foreground)_6%,transparent)] hover:bg-[var(--wash-1)] pointer-coarse:h-10 @max-[40rem]/turn:w-8 @max-[40rem]/turn:px-0 @max-[40rem]/turn:pointer-coarse:w-10"
      disabled={!sessionId}
      title={sessionName ? `Open session: ${sessionName}` : "Open the session of this turn"}
      aria-label="Open session"
      onclick={() => void revealSession()}
    >
      <SessionIcon class="hidden size-4 @max-[40rem]/turn:block" strokeWidth={1.5} aria-hidden="true" />
      <span class="@max-[40rem]/turn:hidden">Open session</span>
    </Button>
  {/if}
{/snippet}

{#snippet barMenu()}
  {#if !organization}<TurnFlagMenu {flag} onSet={setFlag} onClear={clearFlag} />{/if}
  <DropdownMenu.Root bind:open={moreOpen}>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <Button {...props} variant="ghost" size="icon-sm" class="{PAGE_PILL_ICON_BTN} aria-expanded:bg-[var(--wash-3)]" title="More actions" aria-label="More actions">
          <MoreIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
        </Button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-64 max-w-[calc(100vw-2rem)] [&_.menu-row]:text-workspace-chrome">
      {#if !organization}
        <DropdownMenu.Item disabled={!sessionId} onSelect={() => void runMenuAction(() => void openSessionTask())}>
          <TaskIcon size={14} />
          <span class="min-w-0 truncate" title={taskTitle ?? undefined}>{taskTitle ? `Open issue: ${taskTitle}` : "Open issue"}</span>
        </DropdownMenu.Item>
        <DropdownMenu.Item disabled={!sessionId || !prompt} onSelect={() => void runMenuAction(() => void openPromptInComposer())}>
          <ComposeIcon size={14} />
          <span class="whitespace-nowrap">Edit prompt in composer</span>
        </DropdownMenu.Item>
      {/if}
      <DropdownMenu.Item onSelect={() => void runMenuAction(exportTrace)}>
        <ExportIcon size={14} />
        <span class="whitespace-nowrap">Export as JSON</span>
      </DropdownMenu.Item>
      <DropdownMenu.Separator />
      {#if onToggleList}
        <DropdownMenu.Item onSelect={() => void runMenuAction(() => onToggleList?.())}>
          <ListIcon size={14} />
          <span class="whitespace-nowrap">{fullScreen ? "Show the list beside" : "Hide the list"}</span>
        </DropdownMenu.Item>
      {/if}
      <DropdownMenu.Item onSelect={() => insightsStore.setShowSolusInternals(!insightsStore.showSolusInternals)}>
        <SetupIcon size={14} />
        <span class="whitespace-nowrap">{insightsStore.showSolusInternals ? "Hide Solus setup steps" : "Show Solus setup steps"}</span>
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/snippet}

<div class="@container/turn relative flex h-full min-h-0 overflow-hidden bg-background text-foreground" bind:clientWidth={pageWidth}>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col px-8 @max-[44rem]/turn:px-5 @max-[34rem]/turn:px-4">
    <TurnBar
      {listLabel}
      {position}
      {total}
      {onStep}
      onBack={onClose}
      {onClose}
      onFind={tab === "changes" ? undefined : find}
      {panelOpen}
      onTogglePanel={() => setPanelOpen(!panelOpen)}
      {fullScreen}
      actions={barActions}
      menu={barMenu}
    />
    {#if isReading && !view}
      <TurnSkeleton />
    {:else if organizationRead?.status === "failed"}
      <p class="py-16 text-center text-insights-table text-muted-foreground" role="alert">{organizationRead.message}</p>
    {:else if !view || !root || !tree || !headline || !attributes}
      <div class="flex flex-col items-center gap-1.5 py-16 text-insights-table text-muted-foreground">
        <p>No steps are recorded for this turn.</p>
        <p>Solus records a turn from the version that added Insights. Older turns have no data.</p>
      </div>
    {:else}
      <div class="flex shrink-0 items-end gap-6 pt-3.5">
        <div class="min-w-0 flex-1">
          <h1 class="line-clamp-2 text-[1.375rem] leading-7 font-medium tracking-[-0.018em] text-pretty select-text" title={prompt}>{title}</h1>
          <div class="pt-2.5">
            <TurnReadingsLine
              {headline}
              status={statusMark}
              lines={changedLines}
              onOpenStatus={failingSpanId ? () => showStep(failingSpanId) : undefined}
              onOpenCheck={showStep}
              onOpenChanges={() => (tab = "changes")}
            />
          </div>
        </div>
        {#if sessionTurns && sessionTurns.rows.length > 1}
          <SessionTurnPicker view={sessionTurns} onOpenTurn={openTurn} />
        {/if}
      </div>
      <div class="flex shrink-0 items-center justify-between gap-3 pt-5 pb-4">
        <TurnTabs {tab} onChange={(next) => (tab = next)} changedFiles={changedFiles.length || null} />
        {#if tab === "changes" && changedFiles.length > 0}
          <div class={PAGE_PILL_GROUP} role="group" aria-label="Diff view">
            <DiffLayoutToggle inPill diffStyle={diffViewPreferences.diffStyle} onSetStyle={(style) => diffViewPreferences.setDiffStyle(style)} />
            <Button variant="ghost" size="icon-sm" class={PAGE_PILL_ICON_BTN} title={allCollapsed ? "Open all files" : "Close all files"} aria-label={allCollapsed ? "Open all files" : "Close all files"} onclick={collapseAll}>
              {#if allCollapsed}<ExpandIcon class="size-4" strokeWidth={1.5} />{:else}<CollapseIcon class="size-4" strokeWidth={1.5} />{/if}
            </Button>
          </div>
        {/if}
      </div>
      {#if tab === "steps"}
        {#key traceId}
          <TurnSteps bind:this={steps} {tree} {runNumbers} selectedId={selectedStep?.id ?? null} onSelect={selectStep} />
        {/key}
      {:else if tab === "conversation"}
        <TurnConversation bind:this={conversation} {root} serverId={sessionServerId} unavailable={noConversation} {isLive} {paneId} onOpenSession={() => void revealSession()} />
      {:else}
        <TurnChanges
          bind:this={changes}
          change={turnChange}
          files={changedFiles}
          {isLive}
          loadFiles={sessionRecordCtx ? insightsStore.turnFileContents(sessionRecordCtx, traceId) : undefined}
        />
      {/if}
    {/if}
  </div>
  {#if panelOpen && attributes}
    <TurnSidePanel
      {attributes}
      step={tab === "steps" ? selectedStep : null}
      files={tab === "changes" ? changedFiles : []}
      isOverlay={!panelFits}
      onCloseStep={() => selectStep(null)}
      onClose={() => setPanelOpen(false)}
      onOpenTask={(id) => workspace.goToTask(id, "click")}
      onOpenFile={(path) => changes?.scrollToFile(path)}
    />
  {/if}
</div>
