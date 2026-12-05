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

  interface Props {
    traceId: string;
    spanId: string | null;
    fullScreen: boolean;
    onToggleFullScreen?: () => void;
    listLabel: string;
    onClose: () => void;
    position: number;
    total: number;
    onStep: (delta: number) => void;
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
      if (trace?.spans[0]?.hostId) return;
      void workspace.issuesStore.ensureSessionBinding(
        tracedSessionId,
        insightsStore.serverId ?? undefined,
      );
    });
  });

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
  const pulledHostId = $derived(organization ? null : (root?.hostId ?? null));
  const sessionServerId = $derived(
    pulledHostId ? turnHostServerId(pulledHostId, serversStore.servers) : insightsStore.serverId,
  );
  const session = $derived(sessionId && !organization ? insightsStore.sessionSummary(sessionId) : null);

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
  const task = $derived(workspace.issuesStore.peek(taskId) ?? boundTask);
  const taskTitle = $derived(
    task?.title || session?.taskTitle || String(attr(root, "taskTitle") ?? "") || null,
  );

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
  const sessionRecordCtx = $derived(
    sessionId && !pulledHostId && !organization ? workspace.ctxForSessionRecord(sessionId) : null,
  );
  $effect(() => {
    if (!sessionRecordCtx || isLive || !root) return;
    void insightsStore.loadTurnChange(sessionRecordCtx, traceId);
  });
  const flag = $derived(organization ? null : (insightsStore.turnFlags.get(traceId) ?? null));

  const sessionName = $derived(sessionId && !organization ? insightsStore.sessionName(sessionId) : null);

  const canStepQueue = $derived(position > 0 && total > 1);

  function openTurn(id: string): void {
    if (organization) organization.onOpenTurn(id);
    else workspace.openInsightsTurn(id);
  }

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
    if (!tabId || !prompt) return;
    workspace.update({ pendingInput: prompt });
  }


  function exportTrace(): void {
    if (!trace || !view || !root) return;
    downloadText(traceExportFileName(traceId), traceExportJson(trace, view, root));
  }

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
