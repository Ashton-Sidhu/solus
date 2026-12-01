<script lang="ts">
  import type { OrganizationInsightsTurn } from "@solus/contracts/organization-insights";
  import { SubPageCrumbLine } from "../../ui/list-page";
  import { shortId } from "../lib/format";
  import { promptsByTrace } from "../lib/session-summary";
  import { turnBaselines } from "../lib/turn-analysis";
  import { buildTraceView } from "../lib/waterfall";
  import type { TurnTraceRead } from "../organization-insights.store.svelte";
  import TurnDetailSkeleton from "../TurnDetailSkeleton.svelte";
  import TurnReadings from "../TurnReadings.svelte";

  /**
   * One turn of an organization, in the detail panel of the Insights page: the same
   * band and the same readings as a turn of This machine. Its session, its task, and
   * its git change live on the host that ran it, so the organization scope shows the
   * turn's own record only.
   */
  interface Props {
    traceId: string;
    read: TurnTraceRead | undefined;
    /** The turns on screen, for the baselines and the session's prompts. */
    rows: OrganizationInsightsTurn[];
    fullScreen: boolean;
    onToggleFullScreen?: () => void;
    listLabel: string;
    onClose: () => void;
    onOpenTurn: (traceId: string) => void;
    position: number;
    total: number;
    onStep: (delta: number) => void;
  }

  let { traceId, read, rows, fullScreen, onToggleFullScreen, listLabel, onClose, onOpenTurn, position, total, onStep }: Props =
    $props();

  const trace = $derived(read?.status === "ready" ? read.value.trace : null);
  const view = $derived(buildTraceView(trace));
  const root = $derived(view?.root ?? null);
  /** The span a reader opened in the waterfall. */
  let spanId = $state<string | null>(null);
</script>

<div class="flex h-full min-h-0 flex-col overflow-hidden bg-background text-foreground">
  <SubPageCrumbLine
    page="insights"
    onOpenPage={onClose}
    trail={[{ label: listLabel, onOpen: onClose }]}
    leaf={shortId(traceId)}
    leafTitle={traceId}
    copyText={traceId}
    copyTitle="Copy Insights ID"
    stepper={position > 0 ? { onPrevious: () => onStep(-1), onNext: () => onStep(1), itemLabel: "turn", position, total } : undefined}
    onToggleMaximize={onToggleFullScreen}
    maximized={fullScreen}
    maximizeLabel="Expand to full screen"
    restoreLabel="Back to split"
    {onClose}
    clearsWindowControls={fullScreen}
    divided={false}
  />

  <div class="@container min-h-0 flex-1 overflow-y-auto px-6 select-text" data-sb>
    {#if !read || read.status === "loading"}
      <TurnDetailSkeleton />
    {:else if read.status === "failed" || !view || !root || !trace}
      <div class="flex flex-col items-center gap-2 py-16 text-muted-foreground" role="alert">
        <span class="text-insights-chrome"
          >{read.status === "failed" ? read.message : "No spans recorded for this trace"}</span
        >
      </div>
    {:else}
      <TurnReadings
        {trace}
        {view}
        {root}
        isLive={root.endedAt == null}
        session={null}
        sessionName={null}
        taskTitle={root.attrs.taskTitle ?? null}
        baselines={turnBaselines(root, null, rows)}
        prompts={promptsByTrace(rows)}
        change={null}
        showResult={false}
        loadRepoFiles={async () => null}
        {spanId}
        onOpenSpan={(next) => (spanId = next)}
        {onOpenTurn}
      />
    {/if}
  </div>
</div>
