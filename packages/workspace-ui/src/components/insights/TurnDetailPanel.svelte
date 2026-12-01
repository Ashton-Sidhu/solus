<script lang="ts">
  import TaskIcon from "../ui/TaskIcon.svelte";
  import { getWorkspaceContext, serversStore } from "../../contexts";
  import type { MetricsSpan, TurnFlagKind } from "@solus/contracts/observability-types";
  import {
    Download as ExportIcon,
    Ellipsis as MoreIcon,
    MessageSquare as SessionIcon,
    PenLine as ComposeIcon,
  } from "@lucide/svelte";
  import { onDestroy, tick } from "svelte";
  import { toasts } from "../../lib/toasts";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { SubPageCrumbLine } from "../ui/list-page";
  import { shortId } from "./lib/format";
  import { buildTraceView } from "./lib/waterfall";
  import { promptsByTrace } from "./lib/session-summary";
  import { traceExportFileName, traceExportJson, turnBaselines } from "./lib/turn-analysis";
  import { turnStatusBadge } from "./lib/turn-status";
  import { downloadText } from "./lib/trace-export";
  import { insightsStore, type TurnChangeReading } from "./insights.store.svelte";
  import type { OrganizationTurn } from "./organization-insights.store.svelte";
  import { turnHostLabel, turnHostServerId } from "./lib/turn-hosts";
  import TurnDetailSkeleton from "./TurnDetailSkeleton.svelte";
  import TurnFlagMenu from "./TurnFlagMenu.svelte";
  import TurnReadings from "./TurnReadings.svelte";

  /**
   * One turn's detail: the facts, where it sat in the session, its complete
   * span tree, and the attributes the emitter recorded.
   *
   * Mounted beside the list it was opened from rather than in place of it, the
   * way a pull request opens — the rows stay readable while one turn is being
   * read, and the header's stepper walks the list's own order. The panel reads
   * the trace and the session rollup through the insights store, so arriving
   * from the list, from a deep link, or from a neighbouring turn all cost the
   * same and share one cache.
   *
   * The page is ordered by the question a reader opens a turn with: what
   * happened, and why did it take this long or cost this much. So the result
   * leads — what the turn changed and whether it was checked — then the
   * findings (the failure, the repeat, the wait, the cache miss), the trace,
   * and the exchange. Each thought is read on its thinking span in the trace.
   * Everything that is context rather than measurement — the session, the
   * tool ranking, the attribute list — sits in the rail beside them.
   *
   * A turn still running is read again every few seconds until its root
   * closes, so Insights doubles as a monitor of the turn in progress.
   *
   * In an organization's scope (`organization`), the page reads the turn from
   * Solus Cloud and hands it over. Its session, its issue, the marks on it, and
   * its git change are on the host that ran it, so those controls are absent.
   */
  interface Props {
    traceId: string;
    /** Lands the waterfall on this span's detail — an event row's drill path. */
    spanId: string | null;
    fullScreen: boolean;
    /** Absent when the surface has no room for a split in the first place. */
    onToggleFullScreen?: () => void;
    /** What the listing this turn was opened from answers with — the crumb
     *  between "Insights" and this turn, and the way back to the list. */
    listLabel: string;
    onClose: () => void;
    /** 1-based place in the list order; 0 when this turn is not in the list. */
    position: number;
    total: number;
    onStep: (delta: number) => void;
    /** An organization's turn, read by the page; absent on This machine. */
    organization?: OrganizationTurn | null;
  }

  let {
    traceId,
    spanId,
    fullScreen,
    onToggleFullScreen,
    listLabel,
    onClose,
    position,
    total,
    onStep,
    organization = null,
  }: Props = $props();

  const workspace = getWorkspaceContext();

  let loading = $state(true);

  $effect(() => {
    const id = traceId;
    if (organization) return;
    loading = true;
    void insightsStore.loadTurnFlags();
    void insightsStore.loadTrace(id).then((trace) => {
      loading = false;
      const tracedSessionId = trace?.spans.find((span) => span.sessionId)?.sessionId;
      if (!tracedSessionId) return;
      void insightsStore.loadSessionSummary(tracedSessionId);
      void insightsStore.loadSessionName(tracedSessionId);
      // Metrics attrs are a snapshot and older turns may predate task-name
      // capture. Resolve the durable session binding too, so the session table
      // can still open the task the session belongs to.
      if (trace?.spans[0]?.hostId) return;
      void workspace.issuesStore.ensureSessionBinding(
        tracedSessionId,
        insightsStore.serverId ?? undefined,
      );
    });
  });

  // The panel stays mounted from turn to turn; a new turn is read from its top.
  let bodyEl = $state<HTMLElement | null>(null);
  $effect(() => {
    void traceId;
    if (bodyEl) bodyEl.scrollTop = 0;
  });

  const organizationRead = $derived(organization?.read);
  const trace = $derived(
    organization ? (organizationRead?.status === "ready" ? organizationRead.value.trace : null) : insightsStore.trace(traceId),
  );
  const isReading = $derived(organization ? !organizationRead || organizationRead.status === "loading" : loading);
  const view = $derived(buildTraceView(trace));
  const root = $derived(view?.root ?? null);
  const sessionId = $derived(root?.sessionId ?? null);
  /** A turn this person ran on another host and pulled here
   *  (docs/plans/insights-across-hosts.md): its session and its git change
   *  live on that host, which this client reaches only if it is connected. */
  const pulledHostId = $derived(organization ? null : (root?.hostId ?? null));
  const sessionServerId = $derived(
    pulledHostId ? turnHostServerId(pulledHostId, serversStore.servers) : insightsStore.serverId,
  );
  const session = $derived(sessionId && !organization ? insightsStore.sessionSummary(sessionId) : null);

  /** A running turn: its root has not closed. Re-read on a short cadence
   *  until it does, and once more after, so the settled totals land. */
  const isLive = $derived(root != null && root.endedAt == null);
  const LIVE_REFRESH_MS = 2_000;
  let liveTimer: ReturnType<typeof setInterval> | null = null;
  $effect(() => {
    const id = traceId;
    if (!isLive || organization) return;
    liveTimer = setInterval(() => void insightsStore.reloadTrace(id), LIVE_REFRESH_MS);
    return () => {
      if (liveTimer) clearInterval(liveTimer);
      liveTimer = null;
      // The last read while live may predate the close by a beat.
      void insightsStore.reloadTrace(id).then((settled) => {
        const settledSessionId = settled?.spans.find((span) => span.sessionId)?.sessionId;
        if (settledSessionId) void insightsStore.loadSessionSummary(settledSessionId);
      });
    };
  });
  onDestroy(() => {
    if (liveTimer) clearInterval(liveTimer);
  });

  function attr(span: MetricsSpan | null, key: string): string | number | boolean | null {
    const value = span?.attrs[key];
    return value === undefined ? null : value;
  }

  const prompt = $derived(String(attr(root, "prompt") ?? ""));
  const boundTask = $derived(workspace.issuesStore.taskForSession(sessionId));
  const taskId = $derived(
    String(attr(root, "issueId") ?? "") || session?.issueId || boundTask?.id || null,
  );
  // The telemetry title is a dispatch-time snapshot. A session-born task still
  // has its first-prompt title then and receives its generated title after the
  // opening turn. Resolve the recorded task id against the live task store so
  // Insights shows the task's current name rather than that stale prompt.
  const task = $derived(workspace.issuesStore.peek(taskId) ?? boundTask);
  const taskTitle = $derived(
    task?.title || session?.taskTitle || String(attr(root, "taskTitle") ?? "") || null,
  );

  // A root with no end is running whatever status it was opened with.
  const statusBadge = $derived(root ? turnStatusBadge(isLive ? "unknown" : root.status) : null);

  const listedRows = $derived(organization ? organization.rows : insightsStore.volumeRows);
  const baselines = $derived(root ? turnBaselines(root, session, listedRows) : []);
  const prompts = $derived(promptsByTrace(listedRows));
  const storedChange = $derived(insightsStore.turnChange(traceId));
  const pulledHostLabel = $derived(
    pulledHostId
      ? turnHostLabel(
          { hostId: pulledHostId, hostname: String(attr(root, "hostname") ?? "") || null },
          serversStore.servers,
          insightsStore.serverId,
        )
      : null,
  );
  const turnChange = $derived<TurnChangeReading | null>(
    organization ? null : pulledHostLabel ? { status: "elsewhere", host: pulledHostLabel } : storedChange,
  );
  // Git records a turn's change when the turn ends, so a running turn has none
  // to read yet; the host's announcement of the end clears the cached answer.
  const sessionRecordCtx = $derived(
    sessionId && !pulledHostId && !organization ? workspace.ctxForSessionRecord(sessionId) : null,
  );
  $effect(() => {
    if (!sessionRecordCtx || isLive || !root) return;
    void insightsStore.loadTurnChange(sessionRecordCtx, traceId);
  });
  const flag = $derived(organization ? null : (insightsStore.turnFlags.get(traceId) ?? null));

  const sessionName = $derived(sessionId && !organization ? insightsStore.sessionName(sessionId) : null);

  // A queue of one, or a turn the list is not showing (deep-linked, or the
  // query moved on) has nowhere to step to — offer the control only where it
  // moves, rather than leaving two arrows and a blank count.
  const canStepQueue = $derived(position > 0 && total > 1);

  function openTurn(id: string): void {
    if (organization) organization.onOpenTurn(id);
    else workspace.openInsightsTurn(id);
  }

  /** Lands the waterfall on one span: the route carries it, so a finding, a
   *  thought, and an outcome line all open the same way a deep link does. */
  function openSpan(id: string): void {
    if (organization) organization.onOpenSpan(id);
    else workspace.openInsightsTurn(traceId, id);
  }

  function openTask(taskId: string): void {
    workspace.goToTask(taskId, "click");
  }

  async function openSessionTask(): Promise<void> {
    if (!sessionId) return;
    const task =
      boundTask ??
      (await workspace.issuesStore.ensureSessionBinding(
        sessionId,
        insightsStore.serverId ?? undefined,
      ));
    const destinationTaskId = taskId ?? task?.id ?? null;
    if (destinationTaskId) openTask(destinationTaskId);
  }

  /** The session id a span carries is Solus's own, so an open conversation is
   *  focused rather than opened a second time; a closed one is resumed. */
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

  /** The natural next step after spotting a waste: the same ask, in the
   *  session's own composer, ready to be rewritten and sent. The pending
   *  input is the workspace's, picked up by whichever composer takes focus —
   *  the revealed session's, since revealing it focuses it. */
  async function openPromptInComposer(): Promise<void> {
    const tabId = await revealSession();
    if (!tabId || !prompt) return;
    workspace.update({ pendingInput: prompt });
  }


  function exportTrace(): void {
    if (!trace || !view || !root) return;
    downloadText(traceExportFileName(traceId), traceExportJson(trace, view, root));
  }

  /** Close the menu, then act: a row that reveals a session restructures the
   *  workspace under the menu, the same order the pull request overflow uses. */
  let moreOpen = $state(false);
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

{#snippet turnStatus()}
  {#if statusBadge}
    <span
      class="mr-1 flex shrink-0 items-center gap-1.5 text-insights-chrome font-medium"
      style="color:{statusBadge.color}"
    >
      <statusBadge.icon class="size-3.5" aria-hidden="true" />
      {statusBadge.label}
    </span>
  {/if}
{/snippet}

<!-- Two rungs keep the row on one line as the panel narrows: below 44rem
     the session and task verbs are icons, below 30rem the mark is too. -->
{#snippet turnActions()}
  {#if !organization}
  <TurnFlagMenu {flag} onSet={setFlag} onClear={clearFlag} />
  <Button
    variant="ghost"
    size="sm"
    class="h-6.5 gap-2 rounded-full px-3 text-insights-chrome bg-background text-foreground shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_2px_10px_color-mix(in_oklch,var(--foreground)_7%,transparent)] transition-[color,background-color,scale] hover:bg-[var(--wash-1)] active:scale-[0.96] pointer-coarse:tap-area @max-[44rem]:w-6.5 @max-[44rem]:px-0 @max-[44rem]:pointer-coarse:w-10"
    disabled={!sessionId}
    title="Open the conversation this turn belongs to"
    aria-label="Open session"
    onclick={() => void revealSession()}
  >
    <SessionIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
    <span class="@max-[44rem]:hidden">Open session</span>
  </Button>
  <Button
    variant="ghost"
    size="sm"
    class="h-6.5 gap-2 rounded-full px-3 text-insights-chrome bg-background text-foreground shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_2px_10px_color-mix(in_oklch,var(--foreground)_7%,transparent)] transition-[color,background-color,scale] hover:bg-[var(--wash-1)] active:scale-[0.96] pointer-coarse:tap-area @max-[44rem]:w-6.5 @max-[44rem]:px-0 @max-[44rem]:pointer-coarse:w-10"
    disabled={!sessionId}
    title={taskTitle ? `Open issue: ${taskTitle}` : "Open the issue this turn ran under"}
    aria-label="Open issue"
    onclick={() => void openSessionTask()}
  >
    <TaskIcon size={16} aria-hidden="true" />
    <span class="@max-[44rem]:hidden">Open issue</span>
  </Button>
  {/if}
  <DropdownMenu.Root bind:open={moreOpen}>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="ghost"
          size="icon"
          class="size-6.5 rounded-full bg-background text-foreground shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_2px_10px_color-mix(in_oklch,var(--foreground)_7%,transparent)] transition-[color,background-color,scale] hover:bg-[var(--wash-1)] active:scale-[0.96] aria-expanded:bg-[var(--wash-3)] aria-expanded:text-foreground pointer-coarse:tap-area"
          title="More actions"
          aria-label="More actions"
        >
          <MoreIcon size={16} strokeWidth={1.5} aria-hidden="true" />
        </Button>
      {/snippet}
    </DropdownMenu.Trigger>
    <!-- Every label stays on one line: a menu row is a fixed height,
         so a label that wraps overflows its own row. -->
    <DropdownMenu.Content
      side="bottom"
      align="end"
      sideOffset={6}
      class="w-56 max-w-[calc(100vw-2rem)] [&_.menu-row]:text-workspace-chrome"
    >
      {#if !organization}
        <DropdownMenu.Item
          disabled={!sessionId || !prompt}
          onSelect={() => void runMenuAction(() => void openPromptInComposer())}
        >
          <ComposeIcon size={14} />
          <span class="whitespace-nowrap">Edit prompt in composer</span>
        </DropdownMenu.Item>
        <DropdownMenu.Separator />
      {/if}
      <DropdownMenu.Item onSelect={() => void runMenuAction(exportTrace)}>
        <ExportIcon size={14} />
        <span class="whitespace-nowrap">Export as JSON</span>
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/snippet}

<div class="flex h-full min-h-0 flex-col overflow-hidden bg-background text-foreground">
  <!-- The sub page band every record shares. Full screen covers the page's own
       crumb line, so this band carries the whole path back and clears the
       window controls; beside the list it starts at the panel's own edge.
       Either crumb returns to the listing. -->
  <SubPageCrumbLine
    page="insights"
    onOpenPage={onClose}
    trail={[{ label: listLabel, onOpen: onClose }]}
    leaf={shortId(traceId)}
    leafTitle={traceId}
    copyText={traceId}
    copyTitle="Copy Insights ID"
    actions={turnStatus}
    stepper={canStepQueue
      ? {
          onPrevious: () => onStep(-1),
          onNext: () => onStep(1),
          itemLabel: "turn",
          position,
          total,
        }
      : undefined}
    onToggleMaximize={onToggleFullScreen}
    maximized={fullScreen}
    maximizeLabel="Expand to full screen"
    restoreLabel="Back to split"
    {onClose}
    clearsWindowControls={fullScreen}
    divided={false}
  />

  <!-- A container, not the viewport, decides the aside's position: beside the
       list this surface is a 660px panel on a wide screen, and the viewport
       breakpoints would read the screen. -->
  <!-- The app sets `user-select: none` at the root, which is right for a
       keyboard-first workspace and wrong for a page whose whole purpose is
       reading recorded values. The detail body opts back in; the controls
       inside it opt out again so a drag over a row still activates it. -->
  <div class="@container min-h-0 flex-1 overflow-y-auto px-6 select-text" data-sb bind:this={bodyEl}>
    {#if isReading && !view}
      <TurnDetailSkeleton />
    {:else if organizationRead?.status === "failed"}
      <div class="flex flex-col items-center gap-2 py-16 text-muted-foreground" role="alert">
        <span class="text-insights-chrome">{organizationRead.message}</span>
      </div>
    {:else if !view || !root || !trace}
      <div class="flex flex-col items-center gap-2 py-16 text-muted-foreground">
        <span class="text-insights-chrome">No spans recorded for this trace</span>
        <span class="text-insights-chrome"
          >Metrics start at the version that instrumented them; there is no backfill.</span
        >
      </div>
    {:else}
      <TurnReadings
        {trace}
        {view}
        {root}
        {isLive}
        {session}
        {sessionName}
        {taskTitle}
        {baselines}
        {prompts}
        change={turnChange}
        showResult={!!sessionRecordCtx || !!pulledHostId}
        loadRepoFiles={sessionRecordCtx ? insightsStore.repoFileLoader(sessionRecordCtx) : async () => null}
        {spanId}
        actions={turnActions}
        onOpenSpan={openSpan}
        onOpenTurn={openTurn}
        onOpenTask={openTask}
        onOpenSessionTask={() => void openSessionTask()}
      />
    {/if}
  </div>
</div>
